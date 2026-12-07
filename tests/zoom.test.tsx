import { expect, test } from 'claude-code/testing'
import type { Engine, TestBody } from 'claude-code/testing'
import { zoomedBy } from '../hooks/zoom'
import { base64Of, pngBase64, mountRead, imageOutput, answerHost } from './support'

const ZOOM_PANE = 'image-zoom'

function answerZoomOpen(on: Parameters<TestBody>[1]) {
  on('ui.open', { id: ZOOM_PANE }, () => ({ value: { isPlaced: true, requestId: ZOOM_PANE } }))
}

async function mountZoomPane($: Engine, bodyColumns = 100, rows = 30) {
  return $.ui.mount({
    plugin: 'image-render',
    surface: 'terminal',
    component: 'Pane',
    requestId: ZOOM_PANE,
    props: { title: 'shot.png', isFocused: true, bodyColumns, placement: 'inline' },
    viewport: { columns: bodyColumns, rows },
  } as never)
}

test('a PNG Read draws a zoom button under its picture', async ($, on) => {
  const ui = await mountRead($, on, { output: imageOutput(pngBase64(1600, 400)) })

  expect(await ui.find({ key: 'zoom-0' })).toBeDefined()
})

test('pressing the zoom button shows the picture across the zoom pane', async ($, on) => {
  const base64 = pngBase64(1600, 400)
  answerZoomOpen(on)
  const row = await mountRead($, on, { output: imageOutput(base64) })
  await row.press({ key: 'zoom-0' })
  const pane = await mountZoomPane($)
  const image = await pane.find({ type: 'Image' })

  expect(image?.props).toMatchObject({ source: { png: base64 }, columns: 100, rows: 13 })
})

test('the 2 hotkey of the zoom pane draws the picture twice as large', async ($, on) => {
  const base64 = pngBase64(400, 400)
  answerZoomOpen(on)
  const row = await mountRead($, on, { output: imageOutput(base64) })
  await row.press({ key: 'zoom-0' })
  const pane = await mountZoomPane($)
  await pane.press({ key: 'zoom-level-2' })
  const image = await pane.find({ type: 'Image' })

  expect(image?.props).toMatchObject({ columns: 104, rows: 52 })
})

/** An 8x8 RGBA raster whose red channel holds each pixel's index, row by row, so a crop names the pixels it took. */
const indexRaster = () => base64Of(Uint8Array.from({ length: 8 * 8 * 4 }, (_, byte) => (byte % 4 === 0 ? byte / 4 : 255)))

/** The red channel of every pixel of an `{ rgba }` source, row by row. */
function reds(source: unknown): number[] {
  const { rgba } = source as { rgba: string }
  const bytes = Uint8Array.from(atob(rgba), char => char.charCodeAt(0))

  return Array.from({ length: bytes.length / 4 }, (_, pixel) => bytes[pixel * 4] ?? -1)
}

const decodeRuns = (runs: string[][]) => runs.filter(argv => argv.includes('-print'))

async function openRaster($: Engine, on: Parameters<TestBody>[1]) {
  answerZoomOpen(on)
  const runs = answerHost(on, { scratch: indexRaster(), files: { '/repo/der.png': pngBase64(1568, 2178) } })
  const row = await mountRead($, on, { input: { file_path: '/repo/der.png' }, output: imageOutput(pngBase64(1568, 2178)) })
  await row.press({ key: 'zoom-0' })

  return { runs, pane: await mountZoomPane($) }
}

test('pressing the zoom button decodes the original file once and draws it whole at level 1', async ($, on) => {
  const { runs, pane } = await openRaster($, on)
  const image = await pane.find({ type: 'Image' })

  expect(decodeRuns(runs)).toHaveLength(1)
  expect(decodeRuns(runs)[0]?.slice(2, 3)).toEqual(['png:/repo/der.png[0]'])
  expect(image?.props.source).toMatchObject({ width: 8, height: 8 })
  expect(reds(image?.props.source)).toEqual(Array.from({ length: 64 }, (_, pixel) => pixel))
})

test('the 4 key of the zoom pane crops a quarter of each side around the centre without a new process', async ($, on) => {
  const { runs, pane } = await openRaster($, on)
  const before = runs.length
  await pane.press({ key: 'zoom-level-4' })
  const image = await pane.find({ type: 'Image' })

  expect(runs.length).toBe(before)
  expect(image?.props.source).toMatchObject({ width: 2, height: 2 })
  expect(reds(image?.props.source)).toEqual([27, 28, 35, 36])
})

test('the l key of the zoom pane moves the crop right by half its width', async ($, on) => {
  const { pane } = await openRaster($, on)
  await pane.press({ key: 'zoom-level-4' })
  await pane.press({ key: 'zoom-right' })

  expect(reds((await pane.find({ type: 'Image' }))?.props.source)).toEqual([28, 29, 36, 37])
})

const centred = { level: 1, centerX: 0.5, centerY: 0.5 }

test('a wheel tick up zooms in a quarter and a tick down zooms back out', () => {
  expect(zoomedBy(centred, -1).level).toBe(1.25)
  expect(zoomedBy(zoomedBy(centred, -1), 1).level).toBe(1)
})

test('the wheel never zooms out past the whole picture nor in past 16 times', () => {
  expect(zoomedBy(centred, 3).level).toBe(1)
  expect(zoomedBy({ ...centred, level: 16 }, -2).level).toBe(16)
})

test('zooming out by the wheel pulls the centre back inside the picture', () => {
  expect(zoomedBy({ level: 4, centerX: 0.875, centerY: 0.125 }, 7)).toMatchObject({ centerX: 0.5, centerY: 0.5 })
})

test('a key pressed while the original decodes still gets the decoded crop', async ($, on) => {
  answerZoomOpen(on)
  let release = () => {}
  const hold = new Promise<void>(resolve => (release = resolve))
  answerHost(on, { scratch: indexRaster(), files: { '/repo/der.png': pngBase64(1568, 2178) }, hold })
  const row = await mountRead($, on, { input: { file_path: '/repo/der.png' }, output: imageOutput(pngBase64(1568, 2178)) })
  const pressing = row.press({ key: 'zoom-0' })
  const pane = await mountZoomPane($)
  await pane.press({ key: 'zoom-level-4' })
  release()
  await pressing

  expect(reds((await pane.find({ type: 'Image' }))?.props.source)).toEqual([27, 28, 35, 36])
})

test('a picture longer than 2048 pixels on one side is sampled to fit an rgba source', async ($, on) => {
  answerZoomOpen(on)
  answerHost(on, { printed: '3000 170', scratch: base64Of(new Uint8Array(3000 * 170 * 4)), files: { '/repo/der.png': pngBase64(3000, 170) } })
  const row = await mountRead($, on, { input: { file_path: '/repo/der.png' }, output: imageOutput(pngBase64(3000, 170)) })
  await row.press({ key: 'zoom-0' })
  const source = (await (await mountZoomPane($)).find({ type: 'Image' }))?.props.source as { width: number; height: number }

  expect(source.width).toBeLessThanOrEqual(2048)
  expect(source.height).toBeGreaterThanOrEqual(1)
})

test('a zoom pane the surface will not place shows the reason in a toast', async ($, on) => {
  const toasts: string[] = []
  on('ui.open', { id: ZOOM_PANE }, () => ({ value: { isPlaced: false, reason: 'too narrow' } }))
  on('ui.toast', (_, { text }) => (toasts.push(text), { value: undefined }))
  const row = await mountRead($, on, { output: imageOutput(pngBase64(400, 400)) })
  await row.press({ key: 'zoom-0' })

  expect(toasts).toEqual(['zoom: too narrow'])
})

test('panning stops at the edge, so one key back moves the crop at once', async ($, on) => {
  const { pane } = await openRaster($, on)
  await pane.press({ key: 'zoom-level-4' })
  for (let press = 0; press < 5; press += 1) await pane.press({ key: 'zoom-right' })
  await pane.press({ key: 'zoom-left' })

  expect(reds((await pane.find({ type: 'Image' }))?.props.source)).toEqual([29, 30, 37, 38])
})

test('the zoom pane sizes the picture to the room its body has, less the toolbar', async ($, on) => {
  answerZoomOpen(on)
  const row = await mountRead($, on, { output: imageOutput(pngBase64(400, 400)) })
  await row.press({ key: 'zoom-0' })
  const pane = await $.ui.mount({
    plugin: 'image-render',
    surface: 'terminal',
    component: 'Pane',
    requestId: ZOOM_PANE,
    props: { title: 'shot.png', isFocused: true, bodyColumns: 100, placement: 'inline', scroll: { offset: 0, bodyRows: 21, contentRows: 21 } },
    viewport: { columns: 100, rows: 40 },
  } as never)

  expect((await pane.find({ type: 'Image' }))?.props).toMatchObject({ columns: 40, rows: 20 })
})
