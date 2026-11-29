import type { Hook, On } from 'claude-code'

import { decodeRaster } from './convert'
import type { Png } from './png'
import { cropRaster } from './raster'
import type { Crop, Raster, RgbaPicture } from './raster'

type Host = Parameters<Hook<'ui.render'>>[0]
type Size = { width: number; height: number }

export const ZOOM_PANE = 'image-zoom'

const LEVELS = [1, 2, 4, 8] as const
const MAX_LEVEL = 16
const WHEEL_STEP = 1.25
const PANS = [
  { key: 'zoom-left', hotkey: 'h', label: '←', dx: -1, dy: 0 },
  { key: 'zoom-down', hotkey: 'j', label: '↓', dx: 0, dy: 1 },
  { key: 'zoom-up', hotkey: 'k', label: '↑', dx: 0, dy: -1 },
  { key: 'zoom-right', hotkey: 'l', label: '→', dx: 1, dy: 0 },
] as const
// Rows the pane frame and the toolbar take from the viewport.
const PANE_CHROME = 4
const TOOLBAR_ROWS = 1
const PANE_ROWS = 40

/** Which part of the picture the pane shows: a level and the crop's centre, each side from 0 to 1. */
type View = { level: number; centerX: number; centerY: number }

/** `crop`: the view cut from the decoded original; absent, the pane scales `png` by the level. */
type Zoomed = { png: Png; raster?: Raster; view: View; crop?: RgbaPicture }

// The pane draws one picture at a time; a reload of the module forgets it, and the pane then draws what the engine draws.
let zoomed: Zoomed | undefined

/** Opens the zoom pane on `png`, then decodes its original file at `path` once, so each key crops the full resolution in memory. */
export async function openZoom($: Host, png: Png, path?: string): Promise<void> {
  const opening: Zoomed = { png, view: { level: 1, centerX: 0.5, centerY: 0.5 } }
  zoomed = opening
  $.ui.invalidate('ui.render')
  try {
    const opened = await $.ui.open({ id: ZOOM_PANE, title: png.name, focus: true, closeOnEscape: true, rows: PANE_ROWS })
    if (!opened.isPlaced) $.ui.toast(`zoom: ${opened.reason}`)
  } catch (error) {
    // No pane will close, so nothing else would drop the picture.
    zoomed = undefined
    $.ui.toast(`zoom: ${error instanceof Error ? error.message : String(error)}`)

    return
  }
  if (path === undefined) return
  const raster = await decodeRaster($, path)
  // Keys pressed meanwhile replaced `zoomed` but kept its picture; the crop lands on the view they chose.
  if (raster === undefined || zoomed?.png !== png) return
  zoomed = { ...zoomed, raster }
  show($, zoomed.view)
}

/** Moves the pane to `view`: a crop of the decoded original when there is one, `png` scaled by the level otherwise. */
function show($: Host, view: View): void {
  if (zoomed === undefined) return
  const { raster } = zoomed
  zoomed = raster === undefined ? { ...zoomed, view } : { ...zoomed, view, crop: cropRaster(raster, cropOf(raster, view)) }
  $.ui.invalidate('ui.render')
}

export function registerZoom(on: On): void {
  on('ui.close', { id: ZOOM_PANE }, (_$, e, next) => {
    zoomed = undefined

    return next(e)
  })

  // A wheel tick over the pane zooms instead of scrolling it, the window kept where it is; the scroll keys, which carry no pointer, still scroll.
  on('ui.scroll', ($, e, next) => {
    if (e.requestId !== ZOOM_PANE || e.pointer === undefined || zoomed?.raster === undefined) return next(e)
    show($, zoomedBy(zoomed.view, e.by))

    return { deny: 'the zoom pane zooms on the wheel' }
  })

  on('ui.render', { component: 'Pane' }, ($, e, next) => {
    if (e.surface !== 'terminal' || e.requestId !== ZOOM_PANE || zoomed === undefined) return next(e)
    const ui = $.ui.resolve(e)
    if (!('Image' in ui)) return next(e)
    const { Box, Button, Image, Text } = ui
    const { png, view, crop } = zoomed
    const picture = crop ?? png
    const source = crop === undefined ? { png: png.base64 } : crop
    const { columns, rows } = zoomSize(picture, crop === undefined ? view.level : 1, e.props.bodyColumns, bodyRows(e.props.scroll?.bodyRows, e.viewport?.rows))
    const go = (move: (current: View) => View) => () => {
      if (zoomed !== undefined) show($, move(zoomed.view))
    }

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={2}>
          {LEVELS.map(level => (
            <Button key={`zoom-level-${level}`} hotkey={String(level)} plain dimColor={level !== view.level} onPress={go(current => atLevel(current, level))}>
              {level === 1 ? 'fit' : `${level}×`}
            </Button>
          ))}
          {PANS.map(pan => (
            <Button key={pan.key} hotkey={pan.hotkey} plain dimColor onPress={go(current => panned(current, pan.dx, pan.dy))}>
              {pan.label}
            </Button>
          ))}
          <Button key="zoom-close" hotkey="q" role="dismiss" plain dimColor onPress={() => $.ui.close({ id: ZOOM_PANE })}>
            close
          </Button>
          <Text dimColor>{`${view.level.toFixed(view.level % 1 === 0 ? 0 : 2)}× · scroll to zoom`}</Text>
        </Box>
        <Image source={source} columns={columns} rows={rows} alt={png.name} />
      </Box>
    )
  })
}

/** The rows the picture may take: the pane body's room less the toolbar, else the viewport less the frame where the surface gave no room. */
function bodyRows(room: number | undefined, viewportRows: number | undefined): number {
  return room === undefined ? (viewportRows ?? PANE_ROWS) - PANE_CHROME : room - TOOLBAR_ROWS
}

/** The view after `by` wheel ticks, negative toward the top: each tick up zooms in by a quarter, each down back out, from the whole picture to `MAX_LEVEL`. */
export function zoomedBy(view: View, by: number): View {
  return atLevel(view, Math.min(MAX_LEVEL, Math.max(1, view.level * WHEEL_STEP ** -by)))
}

/** The view at `level`, its centre kept where the crop still fits inside the picture. */
function atLevel(view: View, level: number): View {
  return { level, centerX: clampCentre(view.centerX, level), centerY: clampCentre(view.centerY, level) }
}

/** The view moved by half a crop along `dx` and `dy`, stopping at the picture's edges. */
function panned(view: View, dx: number, dy: number): View {
  const step = 1 / (2 * view.level)

  return { ...view, centerX: clampCentre(view.centerX + dx * step, view.level), centerY: clampCentre(view.centerY + dy * step, view.level) }
}

function clampCentre(centre: number, level: number): number {
  const half = 1 / (2 * level)

  return Math.min(1 - half, Math.max(half, centre))
}

/** The region of a `size` picture the view covers: 1/level of each side, around its centre, inside the picture. */
function cropOf(size: Size, view: View): Crop {
  const width = Math.max(1, Math.floor(size.width / view.level))
  const height = Math.max(1, Math.floor(size.height / view.level))
  const left = Math.min(size.width - width, Math.max(0, Math.round(view.centerX * size.width - width / 2)))
  const top = Math.min(size.height - height, Math.max(0, Math.round(view.centerY * size.height - height / 2)))

  return { left, top, width, height }
}

/** Scale 1 fits the pane's width and height; a larger scale multiplies that size, up to what an Image takes, and the pane scrolls it. */
function zoomSize(png: Size, scale: number, bodyColumns: number, bodyRows: number): { columns: number; rows: number } {
  const cap = Math.max(3, bodyRows)
  let columns = Math.max(1, bodyColumns)
  let rows = Math.max(1, Math.round((columns * png.height) / png.width / 2))
  if (rows > cap) {
    columns = Math.max(1, Math.round((cap * 2 * png.width) / png.height))
    rows = cap
  }
  const factor = Math.min(scale, 255 / columns, 255 / rows)

  return { columns: Math.max(1, Math.round(columns * factor)), rows: Math.max(1, Math.round(rows * factor)) }
}
