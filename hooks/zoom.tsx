import type { Hook, On, PaneOpenArgs } from 'claude-code'

import { decodeRaster } from './convert'
import { Gallery } from './gallery'
import type { Picture } from './gallery'
import { cropRaster } from './raster'
import type { Raster, RgbaPicture } from './raster'
import { CELL_ASPECT, fillZoom, initialView, layoutView, panBy, pointerCell, WHEEL_STEP, zoomAt } from './view'
import type { Size, ZoomGeometry, ZoomView } from './view'
import type { DragMessage } from './viewer-client'

type Host = Parameters<Hook<'ui.render'>>[0]
type Viewport = { columns: number; rows: number } | undefined
type Timer = ReturnType<Host['clock']['after']>

export const ZOOM_PANE = 'image-zoom'

// Rows the pane frame takes from the viewport.
const PANE_CHROME = 4
// Rows the pane asks for where the row gave no viewport.
const PANE_ROWS = 40
// The head and the key line are one row each.
const FRAME_ROWS = 2
const HEAD_ROWS = 1
// Where the picture area starts in the pane body's cells: under the head.
const STAGE_ORIGIN = { x: 0, y: HEAD_ROWS }
// The most an Image takes on either side.
const MAX_IMAGE_SIDE = 255
// The key of the pane's one Image once the original is decoded: the picture a swap replaces.
const IMAGE_KEY = 'view-image'
// The key of the Client laid over the picture, which hears the drag.
const DRAG_CLIENT = 'view-drag'
// How long the wheel rests before the picture is swapped at full resolution.
const WHEEL_REST_MS = 150
// Every pixel the source takes, and every second pixel of every second row while the wheel turns.
const FULL_RESOLUTION = 1
const HALF_RESOLUTION = 2

// The gap between the keys of the key line: full labels have room for two cells, short ones for one.
const KEY_GAP = 2
const SHORT_KEY_GAP = 1
const WHEEL_HINT = 'wheel zoom'

/** One key of the key line: its hotkey, the label drawn where the line fits the pane, the one-glyph label drawn where it does not, and what pressing it does. */
type KeyHint = { key: string; hotkey: string; label: string; short: string; press: () => void | Promise<void> }

/** The cells a plain Button draws: the hotkey, a colon and a space, then the label. */
const buttonWidth = (hotkey: string, label: string) => hotkey.length + ': '.length + label.length

/**
 * Whether the key line with its full labels and the wheel hint fits `columns` cells; where it does not, the short labels are drawn.
 *
 * @param {KeyHint[]} keys - The keys of the line.
 * @param {number} columns - The cells across the pane body.
 * @returns {boolean} True when the full line is no wider than the body.
 */
function fitsInRow(keys: KeyHint[], columns: number): boolean {
  const widths = [...keys.map(({ hotkey, label }) => buttonWidth(hotkey, label)), WHEEL_HINT.length]

  return widths.reduce((sum, width) => sum + width, 0) + KEY_GAP * (widths.length - 1) <= columns
}

/** What the pane shows: the picture, which part of it, its decoded original once there is one, and the cells the picture area had when last drawn. */
export type Showing = { key: string; picture: Picture; view: ZoomView; raster?: Raster | undefined; stage?: Size | undefined }

/** What a drag pans from: its number, the view and the cell it measures from, and the cell the pointer was last at. */
type DragBase = { drag: number; view: ZoomView; origin: DragMessage['from']; at: DragMessage['to'] }

/** What the pane shows now: one picture of the gallery at a time, its original decoded for as long as it shows. */
export class Viewer {
  // A reload of the module forgets what shows, and the pane then draws what the engine draws.
  private showing: Showing | undefined
  private rest: Timer | undefined
  private base: DragBase | undefined

  constructor(readonly gallery: Gallery) {}

  /** What the pane shows, or nothing while no picture is open. */
  get current(): Showing | undefined {
    return this.showing
  }

  /** Shows `showing`, or nothing: a closed pane leaves no picture to show. */
  set current(showing: Showing | undefined) {
    this.showing = showing
  }

  /** Holds `timer`, which fires a swap once the wheel rests, in place of the one already waiting. */
  awaitRest(timer: Timer): void {
    this.cancelRest()
    this.rest = timer
  }

  /** Drops the swap that waits for the wheel to rest: another view or picture has taken its place. */
  cancelRest(): void {
    this.rest?.cancel()
    this.rest = undefined
  }

  /**
   * Where the drag `message` belongs to pans from: the view showing when its first message arrived and the cell it was at then, kept for the
   * rest of the drag unless a wheel tick or a key moves the view (`rebase`).
   *
   * @param {DragMessage} message - The drag's latest message.
   * @param {ZoomView} view - The view showing now, taken as the start of a drag not seen before.
   * @returns {DragBase} The view and the cell every move of the drag measures from.
   */
  baseOf(message: DragMessage, view: ZoomView): DragBase {
    const known = this.base?.drag === message.drag ? this.base : { drag: message.drag, view, origin: message.from }
    this.base = { ...known, at: message.to }

    return this.base
  }

  /** Starts the drag held, if any, over from `view` at the cell the pointer is at: a tick or a key moved the view, and the next move pans from there. */
  rebase(view: ZoomView): void {
    if (this.base !== undefined) this.base = { ...this.base, view, origin: this.base.at }
  }

  /** Forgets the drag held: the pointer is up or lost, the picture changed or the pane closed. */
  endDrag(): void {
    this.base = undefined
  }
}

/**
 * Opens the pane on the picture held under `key`, then decodes its original file once, so each key crops the full resolution in memory.
 *
 * @param {Host} $ - The host the row's hook was given.
 * @param {Viewer} viewer - What the pane shows.
 * @param {string} key - The picture's key in the viewer's gallery.
 * @param {Viewport} viewport - The viewport of the row the zoom button is in, which tells how much room to ask for.
 */
export async function openZoom($: Host, viewer: Viewer, key: string, viewport: Viewport): Promise<void> {
  const picture = viewer.gallery.get(key)
  if (picture === undefined) return
  viewer.cancelRest()
  viewer.endDrag()
  viewer.current = { key, picture, view: initialView(picture.png) }
  $.ui.invalidate('ui.render')
  try {
    const opened = await $.ui.open(paneArgs(picture.png.name, viewport))
    if (!opened.isPlaced) $.ui.toast(`zoom: ${opened.reason}`)
  } catch (error) {
    // No pane will close, so nothing else would drop the picture.
    viewer.current = undefined
    $.ui.toast(`zoom: ${error instanceof Error ? error.message : String(error)}`)

    return
  }
  await decode($, viewer, key, picture)
}

/** Moves to the picture `step` places away, wrapping, and shows it whole; only that picture's original stays decoded. */
async function move($: Host, viewer: Viewer, step: number): Promise<void> {
  const { current } = viewer
  const key = current === undefined ? undefined : viewer.gallery.neighbor(current.key, step)
  const picture = key === undefined ? undefined : viewer.gallery.get(key)
  if (current === undefined || key === undefined || picture === undefined) return
  if (key === current.key) return show($, viewer, initialView(sourceOf(current)))
  viewer.cancelRest()
  viewer.endDrag()
  viewer.current = { key, picture, view: initialView(picture.png), stage: current.stage }
  $.ui.invalidate('ui.render')
  await decode($, viewer, key, picture)
}

/** Decodes the file behind `picture` and, if it is still the one showing, crops from it; a view chosen while it decoded is kept, rescaled to the original's pixels. */
async function decode($: Host, viewer: Viewer, key: string, picture: Picture): Promise<void> {
  if (picture.path === undefined) return
  const raster = await decodeRaster($, picture.path)
  const { current } = viewer
  if (raster === undefined || current?.key !== key || current.raster !== undefined) return
  viewer.current = { ...current, raster, view: rescaled(current.view, picture.png, raster) }
  $.ui.invalidate('ui.render')
}

/** Moves the pane to `view` and draws it at full resolution, in place of any swap waiting for the wheel to rest; a drag held goes on from `view`. */
async function show($: Host, viewer: Viewer, view: ZoomView): Promise<void> {
  viewer.cancelRest()
  viewer.rebase(view)
  await draw($, viewer, view, FULL_RESOLUTION)
}

/**
 * Moves the pane to `view`: a decoded picture is swapped in place, which redraws nothing; a picture not decoded yet changes size with
 * the view, so the pane is drawn again.
 *
 * @param {Host} $ - The host the hook was given.
 * @param {Viewer} viewer - What the pane shows.
 * @param {ZoomView} view - The view to show.
 * @param {number} every - `FULL_RESOLUTION` or `HALF_RESOLUTION`: how sparsely a swapped picture samples the original.
 */
async function draw($: Host, viewer: Viewer, view: ZoomView, every: number): Promise<void> {
  if (viewer.current === undefined) return
  viewer.current = { ...viewer.current, view }
  if (viewer.current.raster === undefined) return $.ui.invalidate('ui.render')
  await swap($, viewer, every)
}

/** Swaps the picture at full resolution once the wheel has rested, unless another tick or a key comes first. */
function swapOnceRested($: Host, viewer: Viewer): void {
  viewer.awaitRest(
    $.clock.after(WHEEL_REST_MS, () => {
      viewer.cancelRest()
      void swap($, viewer, FULL_RESOLUTION)
    }),
  )
}

/** Replaces the pane's picture with the current view of the decoded original; where the host refuses, the pane is drawn again, which shows the same view. */
async function swap($: Host, viewer: Viewer, every: number): Promise<void> {
  const { current } = viewer
  if (current?.raster === undefined || current.stage === undefined) return $.ui.invalidate('ui.render')
  const source = frameOf(current.raster, current, current.stage, every)
  const answer = await $.ui.blit({ requestId: ZOOM_PANE, key: IMAGE_KEY, source }).catch((error: unknown) => ({ deny: String(error) }))
  if (answer.deny === undefined) return
  viewer.cancelRest()
  $.ui.invalidate('ui.render')
}

/** Moves the view by `change`, once the pane has drawn and so knows its picture area. */
async function adjust($: Host, viewer: Viewer, change: (geometry: ZoomGeometry, view: ZoomView) => ZoomView): Promise<void> {
  const { current } = viewer
  if (current?.stage === undefined) return
  await show($, viewer, change(geometryOf(current, current.stage), current.view))
}

/** Hooks the pane's drawing, its wheel and its close on `on`, over the picture `viewer` shows; a decoded picture is swapped, not drawn again, on the wheel and the view keys. */
export function registerZoom(on: On, viewer: Viewer): void {
  on('ui.close', { id: ZOOM_PANE }, (_$, e, next) => {
    viewer.cancelRest()
    viewer.endDrag()
    viewer.current = undefined

    return next(e)
  })

  // A wheel tick over the picture zooms around the pointer instead of scrolling the pane; the scroll keys, which carry no pointer, still scroll it.
  // The picture is swapped at half resolution for each tick and at full resolution once the wheel rests.
  on('ui.scroll', async ($, e, next) => {
    const { current } = viewer
    if (e.requestId !== ZOOM_PANE || e.pointer === undefined || current?.raster === undefined || current.stage === undefined) return next(e)
    const cell = pointerCell(e.pointer, current.stage, STAGE_ORIGIN)
    const view = zoomAt(geometryOf(current, current.stage), current.view, WHEEL_STEP ** -e.by, cell)
    swapOnceRested($, viewer)
    viewer.rebase(view)
    await draw($, viewer, view, HALF_RESOLUTION)

    return { deny: 'the zoom pane zooms on the wheel' }
  })

  // The Client over the picture posts a drag as where it began and where the pointer is; the picture follows the pointer, swapped at half
  // resolution for each move and at full resolution on release, or where the release was lost.
  on('ui.message', async ($, e, next) => {
    const { current } = viewer
    const message = e.requestId === ZOOM_PANE && e.element === DRAG_CLIENT ? parseDrag(e.data) : undefined
    if (message === undefined || current?.raster === undefined || current.stage === undefined) return next(e)
    viewer.cancelRest()
    if (message.type === 'end') {
      viewer.endDrag()
      await show($, viewer, current.view)

      return {}
    }
    const base = viewer.baseOf(message, current.view)
    const view = panBy(geometryOf(current, current.stage), base.view, message.to.x - base.origin.x, message.to.y - base.origin.y)
    if (message.type === 'up') {
      viewer.endDrag()
      await show($, viewer, view)
    } else if (message.type === 'move' && !isSameView(view, current.view)) await draw($, viewer, view, HALF_RESOLUTION)

    return {}
  })

  on('ui.render', { component: 'Pane' }, ($, e, next) => {
    const { current } = viewer
    if (e.surface !== 'terminal' || e.requestId !== ZOOM_PANE || current === undefined) return next(e)
    const ui = $.ui.resolve(e)
    if (!('Image' in ui)) return next(e)
    const { Box, Button, Client, Image, Text } = ui
    const stage = stageOf(e.props.bodyColumns, e.props.scroll?.bodyRows, e.viewport?.rows)
    // The keys and the wheel measure by the area this drawing laid the picture out in.
    viewer.current = { ...current, stage }
    const geometry = geometryOf(current, stage)
    const { png } = current.picture
    const layout = layoutView(geometry, current.view)
    const keys: KeyHint[] = [
      { key: 'view-next', hotkey: 'n', label: 'next', short: '›', press: () => move($, viewer, 1) },
      { key: 'view-prev', hotkey: 'p', label: 'prev', short: '‹', press: () => move($, viewer, -1) },
      { key: 'view-fit', hotkey: 'f', label: 'fit/fill', short: '⤢', press: () => adjust($, viewer, (g, view) => (view.zoom > 1 ? initialView(g.source) : { ...view, zoom: fillZoom(g) })) },
      { key: 'view-reset', hotkey: 'r', label: 'reset', short: '↺', press: () => adjust($, viewer, g => initialView(g.source)) },
      { key: 'view-pan-h', hotkey: 'h', label: 'left', short: '←', press: () => adjust($, viewer, (g, view) => panBy(g, view, g.stage.width / 2, 0)) },
      { key: 'view-pan-j', hotkey: 'j', label: 'down', short: '↓', press: () => adjust($, viewer, (g, view) => panBy(g, view, 0, -g.stage.height / 2)) },
      { key: 'view-pan-k', hotkey: 'k', label: 'up', short: '↑', press: () => adjust($, viewer, (g, view) => panBy(g, view, 0, g.stage.height / 2)) },
      { key: 'view-pan-l', hotkey: 'l', label: 'right', short: '→', press: () => adjust($, viewer, (g, view) => panBy(g, view, -g.stage.width / 2, 0)) },
    ]
    const isFull = fitsInRow(keys, e.props.bodyColumns)
    const { columns, rows } = scaledSize(layoutView(geometry, initialView(geometry.source)).rect, layout.view.zoom)
    const picture =
      current.raster === undefined ? (
        <Image source={{ png: png.base64 }} columns={columns} rows={rows} alt={png.name} />
      ) : (
        <Box position="relative" width={stage.width} height={stage.height}>
          <Image key={IMAGE_KEY} source={frameOf(current.raster, current, stage, FULL_RESOLUTION)} columns={stage.width} rows={stage.height} alt={png.name} />
          <Box position="absolute" top={0} left={0}>
            <Client key={DRAG_CLIENT} module="./viewer-client.ts" width={stage.width} height={stage.height} props={{}} />
          </Box>
        </Box>
      )

    return (
      <Box flexDirection="column">
        <Box key="view-head" flexDirection="row" gap={1} height={HEAD_ROWS} overflow="hidden">
          <Box flexShrink={1}>
            <Text bold wrap="truncate-end">
              {png.name}
            </Text>
          </Box>
          <Text dimColor>·</Text>
          <Text dimColor>{`${viewer.gallery.position(current.key) ?? 1} of ${viewer.gallery.size}`}</Text>
          <Text dimColor>·</Text>
          <Text dimColor>esc</Text>
        </Box>
        {picture}
        <Box key="view-keys" flexDirection="row" gap={isFull ? KEY_GAP : SHORT_KEY_GAP} height={1} overflow="hidden">
          {keys.map(({ key, hotkey, label, short, press }) => (
            <Button key={key} hotkey={hotkey} plain dimColor onPress={press}>
              {isFull ? label : short}
            </Button>
          ))}
          {isFull ? <Text dimColor>{WHEEL_HINT}</Text> : null}
        </Box>
      </Box>
    )
  })
}

/** Whether two views show the same part of the picture. */
function isSameView(a: ZoomView, b: ZoomView): boolean {
  return a.zoom === b.zoom && a.x === b.x && a.y === b.y
}

/** The cell a Client posted, or nothing where it is not a pair of numbers. */
function parseCell(value: unknown): { x: number; y: number } | undefined {
  if (typeof value !== 'object' || value === null || !('x' in value) || !('y' in value)) return undefined

  return typeof value.x === 'number' && Number.isFinite(value.x) && typeof value.y === 'number' && Number.isFinite(value.y) ? { x: value.x, y: value.y } : undefined
}

/** What the Client posted for a drag, or nothing where `data` is not one: a post is the code's word, not a fact. */
function parseDrag(data: unknown): DragMessage | undefined {
  if (typeof data !== 'object' || data === null || !('drag' in data) || !('type' in data) || !('from' in data) || !('to' in data)) return undefined
  const { drag, type } = data
  const from = parseCell(data.from)
  const to = parseCell(data.to)
  if (typeof drag !== 'number' || (type !== 'down' && type !== 'move' && type !== 'up' && type !== 'end') || from === undefined || to === undefined) return undefined

  return { drag, type, from, to }
}

/** The pane's open request: the whole window where the surface seats one, else the most room it gives (docked it caps the columns), which the row's viewport tells. */
function paneArgs(title: string, viewport: Viewport): PaneOpenArgs {
  const args = { id: ZOOM_PANE, title, focus: true, closeOnEscape: true, placement: 'full' } as const

  return viewport === undefined ? { ...args, rows: PANE_ROWS } : { ...args, rows: Math.max(1, viewport.rows - PANE_CHROME), columns: viewport.columns }
}

/** The current view of `raster` as one picture the size of the stage, the crop letterboxed in transparent pixels so a swap never changes the Image's cells. */
function frameOf(raster: Raster, showing: Showing, stage: Size, every: number): RgbaPicture {
  const { crop, rect } = layoutView(geometryOf(showing, stage), showing.view)

  return cropRaster(raster, crop, { stage, rect }, every)
}

/** The picture area in cells: the pane body's room less the head and the key line, else the viewport less the frame where the surface gave no room. */
function stageOf(bodyColumns: number, room: number | undefined, viewportRows: number | undefined): Size {
  const rows = room ?? (viewportRows ?? PANE_ROWS) - PANE_CHROME

  return { width: Math.min(MAX_IMAGE_SIDE, Math.max(1, bodyColumns)), height: Math.min(MAX_IMAGE_SIDE, Math.max(1, rows - FRAME_ROWS)) }
}

/** The pixels the view is measured in: the decoded original's when there is one, else the drawn PNG's. */
function sourceOf(showing: Showing): Size {
  return showing.raster ?? showing.picture.png
}

function geometryOf(showing: Showing, stage: Size): ZoomGeometry {
  return { source: sourceOf(showing), stage, cellAspect: CELL_ASPECT }
}

/** The view over the PNG's pixels moved onto the original's, which has the same picture at another size. */
function rescaled(view: ZoomView, from: Size, to: Size): ZoomView {
  return { zoom: view.zoom, x: (view.x * to.width) / from.width, y: (view.y * to.height) / from.height }
}

/** The fitted size grown by the zoom, up to what an Image takes; the pane scrolls what is larger than its room. */
function scaledSize(fit: Size, zoom: number): { columns: number; rows: number } {
  const factor = Math.min(zoom, MAX_IMAGE_SIDE / fit.width, MAX_IMAGE_SIDE / fit.height)

  return { columns: Math.max(1, Math.round(fit.width * factor)), rows: Math.max(1, Math.round(fit.height * factor)) }
}
