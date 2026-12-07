import { expect, mock, test } from 'claude-code/testing'
import type { JsonValue } from 'claude-code'
import type { Engine, TestBody } from 'claude-code/testing'
import { CELL_ASPECT, initialView, layoutView } from '../hooks/view'
import { base64Of, pngBase64, mountRead, imageOutput, answerHost, VIEWPORT } from './support'

const ZOOM_PANE = 'image-zoom'
const NEXT = 'view-next'
const PREV = 'view-prev'
const FIT = 'view-fit'
const RESET = 'view-reset'
const ZOOM_BUTTON = 'zoom-0'
const PAN = { h: 'view-pan-h', j: 'view-pan-j', k: 'view-pan-k', l: 'view-pan-l' }

type On = Parameters<TestBody>[1]

function answerZoomOpen(on: On) {
  on('ui.open', { id: ZOOM_PANE }, () => ({ value: { isPlaced: true, requestId: ZOOM_PANE } }))
}

async function mountZoomPane($: Engine, bodyColumns = 100, rows = 30) {
  return $.ui.mount<'terminal', 'Pane'>({
    plugin: 'image-render',
    surface: 'terminal',
    component: 'Pane',
    requestId: ZOOM_PANE,
    props: { title: 'shot.png', isFocused: true, bodyColumns, placement: 'inline' },
    viewport: { columns: bodyColumns, rows },
  } as never)
}

/** The pane as the surface draws it with `bodyRows` rows of room. */
async function mountRoomyPane($: Engine, bodyColumns: number, bodyRows: number) {
  return $.ui.mount<'terminal', 'Pane'>({
    plugin: 'image-render',
    surface: 'terminal',
    component: 'Pane',
    requestId: ZOOM_PANE,
    props: { title: 'shot.png', isFocused: true, bodyColumns, placement: 'inline', scroll: { offset: 0, bodyRows, contentRows: bodyRows } },
    viewport: { columns: bodyColumns, rows: 40 },
  } as never)
}

const engineRow = (on: On) =>
  on('ui.render', { component: 'ToolUse' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text key="engine-row">engine row</Text>
  })

type Row = { tool?: string; input?: unknown; output: unknown; viewport?: { columns: number; rows: number } | null }

/** A finished tool row drawn under `requestId`, as the transcript draws each row under its own id. */
async function mountRow($: Engine, requestId: string, row: Row) {
  const viewport = row.viewport === undefined ? VIEWPORT : row.viewport

  return $.ui.mount({
    plugin: 'image-render',
    surface: 'terminal',
    component: 'ToolUse',
    requestId,
    props: {
      tool_use_id: requestId,
      tool: row.tool ?? 'Read',
      input: row.input ?? { file_path: '/repo/shot.png' },
      isRunning: false,
      isErrored: false,
      isInterrupted: false,
      output: row.output,
    },
    ...(viewport === null ? {} : { viewport }),
  } as never)
}

const readRow = (name: string, width: number, height: number): Row => ({ input: { file_path: `/repo/${name}` }, output: imageOutput(pngBase64(width, height)) })

const mcpBlock = (width: number, height: number) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: pngBase64(width, height) } })
const mcpRow = (...sizes: Array<[number, number]>): Row => ({ tool: 'mcp__probe__shot', input: {}, output: sizes.map(([width, height]) => mcpBlock(width, height)) })

/** A RGBA raster whose red channel holds each pixel's index, row by row, so a crop names the pixels it took. */
const indexRaster = (width: number, height: number) => base64Of(Uint8Array.from({ length: width * height * 4 }, (_, byte) => (byte % 4 === 0 ? byte / 4 : 255)))

/** The red channel of every pixel of an `{ rgba }` source, row by row. */
function reds(source: unknown): number[] {
  const { rgba } = source as { rgba: string }
  const bytes = Uint8Array.from(atob(rgba), char => char.charCodeAt(0))

  return Array.from({ length: bytes.length / 4 }, (_, pixel) => bytes[pixel * 4] ?? -1)
}

/** The red channel of the opaque pixels of an `{ rgba }` source, row by row: the picture without the transparent frame around it. */
function shownReds(source: unknown): number[] {
  const { rgba } = source as { rgba: string }
  const bytes = Uint8Array.from(atob(rgba), char => char.charCodeAt(0))

  return Array.from({ length: bytes.length / 4 }, (_, pixel) => pixel).filter(pixel => bytes[pixel * 4 + 3] === 255).map(pixel => bytes[pixel * 4] ?? -1)
}

/** The indexes of the pixels of a `width` by `height` window at `left`, `top` of a raster `rasterWidth` pixels wide. */
const windowOf = (rasterWidth: number, left: number, top: number, width: number, height: number) =>
  Array.from({ length: width * height }, (_, pixel) => (top + Math.floor(pixel / width)) * rasterWidth + left + (pixel % width))

const decodeRuns = (runs: string[][]) => runs.filter(argv => argv.includes('-print'))

async function imageOf(pane: Awaited<ReturnType<typeof mountZoomPane>>) {
  return (await pane.find({ type: 'Image' }))?.props
}

async function openRaster($: Engine, on: On) {
  answerZoomOpen(on)
  engineRow(on)
  const runs = answerHost(on, { scratch: indexRaster(8, 8), files: { '/repo/der.png': pngBase64(1568, 2178) } })
  const row = await mountRead($, on, { input: { file_path: '/repo/der.png' }, output: imageOutput(pngBase64(1568, 2178)) })
  await row.press({ key: 'zoom-0' })

  return { runs, pane: await mountZoomPane($) }
}

/** Opens a decoded `width` by `height` picture in a pane whose picture area is `columns` by `bodyRows - 2` cells. */
async function openPicture($: Engine, on: On, { width, height, columns = 40, bodyRows = 22 }: { width: number; height: number; columns?: number; bodyRows?: number }) {
  answerZoomOpen(on)
  engineRow(on)
  const runs = answerHost(on, { printed: `${width} ${height}`, scratch: indexRaster(width, height), files: { '/repo/pic.png': pngBase64(width, height) } })
  const row = await mountRow($, 'toolu_1', readRow('pic.png', width, height))
  await row.press({ key: 'zoom-0' })

  return { runs, pane: await mountRoomyPane($, columns, bodyRows) }
}

const texts = async (pane: Awaited<ReturnType<typeof mountZoomPane>>) => (await pane.findAll({ type: 'Text' })).map(node => node.text)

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

test('pressing the zoom button decodes the original file once and draws it whole', async ($, on) => {
  const { runs, pane } = await openRaster($, on)
  const image = await pane.find({ type: 'Image' })

  expect(decodeRuns(runs)).toHaveLength(1)
  expect(decodeRuns(runs)[0]?.slice(2, 3)).toEqual(['png:/repo/der.png[0]'])
  expect(shownReds(image?.props.source)).toEqual(Array.from({ length: 64 }, (_, pixel) => pixel))
})

test('a key pressed while the original decodes still gets the decoded crop', async ($, on) => {
  answerZoomOpen(on)
  engineRow(on)
  let release = () => {}
  const hold = new Promise<void>(resolve => (release = resolve))
  answerHost(on, { printed: '16 8', scratch: indexRaster(16, 8), files: { '/repo/pic.png': pngBase64(16, 8) }, hold })
  const row = await mountRow($, 'toolu_1', readRow('pic.png', 16, 8))
  const pressing = row.press({ key: 'zoom-0' })
  const pane = await mountRoomyPane($, 40, 22)
  await pane.press({ key: FIT })
  release()
  await pressing

  expect(reds((await imageOf(pane))?.source)).toEqual(windowOf(16, 4, 0, 8, 8))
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

/** Three pictures: one Read and an MCP call with two blocks, drawn in that order. */
async function drawThree($: Engine, on: On) {
  answerZoomOpen(on)
  engineRow(on)
  const read = await mountRow($, 'toolu_a', readRow('first.png', 400, 400))
  const mcp = await mountRow($, 'toolu_b', mcpRow([400, 400], [400, 400]))

  return { read, mcp }
}

test('the viewer gallery opens at the pressed picture with its name and its place among all the pictures drawn', async ($, on) => {
  const { mcp } = await drawThree($, on)
  await mcp.press({ key: 'zoom-0' })
  const pane = await mountZoomPane($)

  expect(await texts(pane)).toEqual(expect.arrayContaining(['mcp__probe__shot image 1', '2 of 3']))
})

test('the viewer gallery opens at the last picture when its button is pressed', async ($, on) => {
  const { mcp } = await drawThree($, on)
  await mcp.press({ key: 'zoom-1' })

  expect(await texts(await mountZoomPane($))).toEqual(expect.arrayContaining(['mcp__probe__shot image 2', '3 of 3']))
})

test('the viewer gallery moves to the next picture with n, wraps to the first, and back to the last with p', async ($, on) => {
  const { mcp } = await drawThree($, on)
  await mcp.press({ key: 'zoom-0' })
  const pane = await mountZoomPane($)
  const placeAfter = async (key: string) => {
    await pane.press({ key })

    return (await texts(pane)).filter(text => / of 3$/.test(text ?? ''))
  }

  expect(await placeAfter(NEXT)).toEqual(['3 of 3'])
  expect(await placeAfter(NEXT)).toEqual(['1 of 3'])
  expect(await texts(pane)).toContain('first.png')
  expect(await placeAfter(PREV)).toEqual(['3 of 3'])
  expect(await texts(pane)).toContain('mcp__probe__shot image 2')
})

test('the viewer gallery draws the next picture of a Read from its own file and drops the raster of the one it left', async ($, on) => {
  answerZoomOpen(on)
  engineRow(on)
  const runs = answerHost(on, { printed: '16 8', scratch: indexRaster(16, 8), files: { '/repo/a.png': pngBase64(16, 8), '/repo/b.png': pngBase64(16, 8) } })
  const first = await mountRow($, 'toolu_a', readRow('a.png', 16, 8))
  await mountRow($, 'toolu_b', readRow('b.png', 16, 8))
  await first.press({ key: 'zoom-0' })
  const pane = await mountRoomyPane($, 40, 22)
  await pane.press({ key: NEXT })
  await pane.press({ key: PREV })

  expect(decodeRuns(runs).map(argv => argv[2])).toEqual(['png:/repo/a.png[0]', 'png:/repo/b.png[0]', 'png:/repo/a.png[0]'])
})

test('the viewer gallery shows each picture it moves to whole, whatever the view it left', async ($, on) => {
  answerZoomOpen(on)
  engineRow(on)
  answerHost(on, { printed: '16 8', scratch: indexRaster(16, 8), files: { '/repo/a.png': pngBase64(16, 8), '/repo/b.png': pngBase64(16, 8) } })
  const first = await mountRow($, 'toolu_a', readRow('a.png', 16, 8))
  await mountRow($, 'toolu_b', readRow('b.png', 16, 8))
  await first.press({ key: 'zoom-0' })
  const pane = await mountRoomyPane($, 40, 22)
  await pane.press({ key: FIT })

  expect(reds((await imageOf(pane))?.source)).toEqual(windowOf(16, 4, 0, 8, 8))
  await pane.press({ key: NEXT })

  expect(shownReds((await imageOf(pane))?.source)).toEqual(windowOf(16, 0, 0, 16, 8))
  await pane.press({ key: FIT })
  await pane.press({ key: PREV })

  expect(shownReds((await imageOf(pane))?.source)).toEqual(windowOf(16, 0, 0, 16, 8))
})

test('the viewer gallery shows a picture without a file whole after a move too', async ($, on) => {
  const { mcp } = await drawThree($, on)
  await mcp.press({ key: 'zoom-0' })
  const pane = await mountZoomPane($)
  await pane.press({ key: FIT })

  expect(await imageOf(pane)).toMatchObject({ columns: 100, rows: 50 })
  await pane.press({ key: NEXT })

  expect(await imageOf(pane)).toMatchObject({ columns: 48, rows: 24 })
})

test('the viewer gallery holds a row once however often the row is drawn again', async ($, on) => {
  const { read, mcp } = await drawThree($, on)
  await read.unmount()
  await mcp.unmount()
  const again = await mountRow($, 'toolu_a', readRow('first.png', 400, 400))
  await mountRow($, 'toolu_b', mcpRow([400, 400], [400, 400]))
  await again.press({ key: 'zoom-0' })

  expect(await texts(await mountZoomPane($))).toContain('1 of 3')
})

test('the viewer gallery shows 1 of 1 for a lone picture and keeps it on n and p', async ($, on) => {
  answerZoomOpen(on)
  engineRow(on)
  const row = await mountRow($, 'toolu_a', readRow('only.png', 400, 400))
  await row.press({ key: 'zoom-0' })
  const pane = await mountZoomPane($)

  expect(await texts(pane)).toEqual(expect.arrayContaining(['only.png', '1 of 1']))
  await pane.press({ key: NEXT })
  expect(await texts(pane)).toEqual(expect.arrayContaining(['only.png', '1 of 1']))
  await pane.press({ key: PREV })
  expect(await texts(pane)).toEqual(expect.arrayContaining(['only.png', '1 of 1']))
})

test('the viewer fit and fill draws a crop of the full height and half the width of a 2 to 1 picture the first time f is pressed', async ($, on) => {
  const { pane } = await openPicture($, on, { width: 16, height: 8 })
  await pane.press({ key: FIT })
  const image = await imageOf(pane)

  expect(image?.source).toMatchObject({ width: 8, height: 8 })
  expect(reds(image?.source)).toEqual(windowOf(16, 4, 0, 8, 8))
  expect(image).toMatchObject({ columns: 40, rows: 20 })
})

test('the viewer fit and fill draws the whole picture when f is pressed again', async ($, on) => {
  const { pane } = await openPicture($, on, { width: 16, height: 8 })
  await pane.press({ key: FIT })
  await pane.press({ key: FIT })
  const image = await imageOf(pane)

  expect(shownReds(image?.source)).toEqual(windowOf(16, 0, 0, 16, 8))
  expect(image).toMatchObject({ columns: 40, rows: 20 })
})

test('the viewer fit and fill draws the whole picture on r after f and a pan to the right', async ($, on) => {
  const { pane } = await openPicture($, on, { width: 16, height: 8 })
  await pane.press({ key: FIT })
  await pane.press({ key: PAN.l })

  expect(reds((await imageOf(pane))?.source)).toEqual(windowOf(16, 8, 0, 8, 8))
  await pane.press({ key: RESET })

  expect(shownReds((await imageOf(pane))?.source)).toEqual(windowOf(16, 0, 0, 16, 8))
})

test('the viewer fit and fill moves a filled wide picture sideways by half its crop on h and l and stops at each edge', async ($, on) => {
  const { pane } = await openPicture($, on, { width: 16, height: 8 })
  const leftAfter = async (key?: string) => {
    if (key !== undefined) await pane.press({ key })

    return reds((await imageOf(pane))?.source)[0]
  }
  await pane.press({ key: FIT })

  expect(await leftAfter()).toBe(4)
  expect(await leftAfter(PAN.l)).toBe(8)
  expect(await leftAfter(PAN.l)).toBe(8)
  expect(await leftAfter(PAN.h)).toBe(4)
  expect(await leftAfter(PAN.h)).toBe(0)
  expect(await leftAfter(PAN.h)).toBe(0)
  expect(await leftAfter(PAN.l)).toBe(4)
})

test('the viewer fit and fill moves a filled tall picture up and down by half its crop on j and k and stops at each edge', async ($, on) => {
  const { pane } = await openPicture($, on, { width: 8, height: 16 })
  const topAfter = async (key?: string) => {
    if (key !== undefined) await pane.press({ key })

    return (reds((await imageOf(pane))?.source)[0] ?? 0) / 8
  }
  await pane.press({ key: FIT })

  expect(await topAfter()).toBe(4)
  expect(await topAfter(PAN.j)).toBe(8)
  expect(await topAfter(PAN.j)).toBe(8)
  expect(await topAfter(PAN.k)).toBe(4)
  expect(await topAfter(PAN.k)).toBe(0)
  expect(await topAfter(PAN.k)).toBe(0)
})

test('the viewer fit and fill keeps a picture whole under f when its aspect already fills the pane', async ($, on) => {
  const { pane } = await openPicture($, on, { width: 16, height: 8, columns: 40, bodyRows: 12 })
  await pane.press({ key: FIT })
  const image = await imageOf(pane)

  expect(image?.source).toMatchObject({ width: 16, height: 8 })
  expect(image).toMatchObject({ columns: 40, rows: 10 })
})

test('the viewer fit and fill scales a picture with no file to cover the pane on f, and back on a second f', async ($, on) => {
  answerZoomOpen(on)
  engineRow(on)
  const row = await mountRow($, 'toolu_b', mcpRow([1600, 400]))
  await row.press({ key: 'zoom-0' })
  const pane = await mountRoomyPane($, 40, 22)

  expect(await imageOf(pane)).toMatchObject({ columns: 40, rows: 5 })
  await pane.press({ key: FIT })
  expect(await imageOf(pane)).toMatchObject({ columns: 160, rows: 20 })
  await pane.press({ key: FIT })
  expect(await imageOf(pane)).toMatchObject({ columns: 40, rows: 5 })
})

test('the viewer pane room asks for the whole window, the viewport rows less the frame and its columns, focused and closing on escape', async ($, on) => {
  const opens: unknown[] = []
  on('ui.open', { id: ZOOM_PANE }, (_, args) => (opens.push(args), { value: { isPlaced: true, requestId: ZOOM_PANE } }))
  engineRow(on)
  const row = await mountRow($, 'toolu_a', { ...readRow('shot.png', 400, 400), viewport: { columns: 120, rows: 40 } })
  await row.press({ key: 'zoom-0' })

  expect(opens).toHaveLength(1)
  expect(opens[0]).toMatchObject({ id: ZOOM_PANE, focus: true, closeOnEscape: true, title: 'shot.png', placement: 'full', rows: 36, columns: 120 })
})

test('the viewer pane room still asks for the whole window, with the default rows and no columns, when the row has no viewport', async ($, on) => {
  const opens: unknown[] = []
  on('ui.open', { id: ZOOM_PANE }, (_, args) => (opens.push(args), { value: { isPlaced: true, requestId: ZOOM_PANE } }))
  engineRow(on)
  const row = await mountRow($, 'toolu_a', { ...readRow('shot.png', 400, 400), viewport: null })
  await row.press({ key: 'zoom-0' })

  expect(opens[0]).toMatchObject({ id: ZOOM_PANE, placement: 'full', rows: 40 })
  expect(opens[0]).not.toHaveProperty('columns')
})

test('the viewer pane room shows the reason in a toast when the surface refuses the pane', async ($, on) => {
  const toasts: string[] = []
  on('ui.open', { id: ZOOM_PANE }, () => ({ value: { isPlaced: false, reason: 'no room' } }))
  on('ui.toast', (_, { text }) => (toasts.push(text), { value: undefined }))
  engineRow(on)
  const row = await mountRow($, 'toolu_a', { ...readRow('shot.png', 400, 400), viewport: { columns: 120, rows: 40 } })
  await row.press({ key: 'zoom-0' })

  expect(toasts).toEqual(['zoom: no room'])
})

test('the viewer pane room sizes the picture to the rows its body has less the head and the key line', async ($, on) => {
  answerZoomOpen(on)
  const row = await mountRead($, on, { output: imageOutput(pngBase64(400, 400)) })
  await row.press({ key: 'zoom-0' })
  const pane = await mountRoomyPane($, 100, 21)

  expect((await imageOf(pane))).toMatchObject({ columns: 38, rows: 19 })
})

for (const [shape, width, height] of [['wide', 16, 8], ['tall', 8, 16]] as const) {
  test(`the viewer pane room never draws the head, a ${shape} picture and the key line taller than the body rows`, async ($, on) => {
    const { pane } = await openPicture($, on, { width, height, columns: 100, bodyRows: 12 })
    await pane.press({ key: FIT })

    expect(((await imageOf(pane))?.rows as number) + 2).toBeLessThanOrEqual(12)
  })
}

test('the viewer head and keys heads the pane with the name, the place and esc, the picture under it and the key line under that', async ($, on) => {
  const { pane } = await openPicture($, on, { width: 16, height: 8, columns: 100 })
  const nodes = (await pane.findAll({})).filter(node => node.type === 'Text' || node.type === 'Image' || node.type === 'Button')

  expect(nodes.slice(0, 6).map(node => node.type)).toEqual(['Text', 'Text', 'Text', 'Text', 'Text', 'Image'])
  expect(nodes.slice(0, 5).map(node => node.text)).toEqual(['pic.png', '·', '1 of 1', '·', 'esc'])
  expect(nodes.slice(6).map(node => node.type)).toEqual([...Array<string>(8).fill('Button'), 'Text'])
})

test('the viewer head and keys draws one dim key line with the keys of the viewer and the wheel', async ($, on) => {
  const { pane } = await openPicture($, on, { width: 16, height: 8, columns: 100 })
  const buttons = await pane.findAll({ type: 'Button' })
  const wheel = (await pane.findAll({ type: 'Text' })).at(-1)

  expect(buttons.map(node => node.props.hotkey)).toEqual(['n', 'p', 'f', 'r', 'h', 'j', 'k', 'l'])
  expect(buttons.every(node => node.props.dimColor === true && node.props.plain === true)).toBe(true)
  expect(wheel).toMatchObject({ text: 'wheel zoom', props: { dimColor: true } })
})

test('the viewer head and keys draws no level button, no arrow button and no close button', async ($, on) => {
  const { pane } = await openPicture($, on, { width: 16, height: 8, columns: 100 })
  const nodes = await pane.findAll({})
  const labels = (await pane.findAll({ type: 'Button' })).map(node => node.text ?? '')

  expect(nodes.filter(node => /^zoom-/.test(node.key ?? ''))).toEqual([])
  expect(labels.filter(label => /[←↓↑→×]|close|[0-9]/.test(label))).toEqual([])
})

for (const [shape, width, height] of [['decoded', 16, 8], ['undecoded', 1600, 400]] as const) {
  test(`the viewer pane room keeps a ${shape} picture within 255 columns and rows in a body wider and taller than that`, async ($, on) => {
    answerZoomOpen(on)
    engineRow(on)
    if (shape === 'decoded') answerHost(on, { printed: `${width} ${height}`, scratch: indexRaster(width, height), files: { '/repo/pic.png': pngBase64(width, height) } })
    const row = await mountRow($, 'toolu_1', shape === 'decoded' ? readRow('pic.png', width, height) : mcpRow([width, height]))
    await row.press({ key: 'zoom-0' })
    const pane = await mountRoomyPane($, 300, 300)
    const sizes = async () => {
      const { columns, rows } = (await imageOf(pane)) as { columns: number; rows: number }

      return [columns, rows]
    }
    const within = (sizes: number[]) => sizes.every(side => side >= 1 && side <= 255)

    expect(within(await sizes())).toBe(true)
    await pane.press({ key: FIT })
    expect(within(await sizes())).toBe(true)
  })
}

const engineGroup = (on: On) =>
  on('ui.render', { component: 'ToolGroup' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine group</Text>
  })

type GroupRead = { name: string; isDone: boolean; id?: string }

/** A collapsed group drawn under `requestId`; a call without an `id` is one the host gave no `tool_use_id`. */
async function mountGroup($: Engine, requestId: string, reads: GroupRead[]) {
  return $.ui.mount({
    plugin: 'image-render',
    surface: 'terminal',
    component: 'ToolGroup',
    requestId,
    props: {
      calls: reads.map(({ name, isDone, id }) => ({
        ...(id === undefined ? {} : { tool_use_id: id }),
        tool: 'Read',
        input: { file_path: `/repo/${name}` },
        isRunning: !isDone,
        isErrored: false,
        isInterrupted: false,
        ...(isDone ? { output: imageOutput(pngBase64(400, 400)) } : {}),
      })),
      isActive: false,
      isExpanded: false,
    },
    viewport: VIEWPORT,
  } as never)
}

/** What the pane shows after `press` on the zoom button `button` of `row`; the pane is closed again so another press can open it. */
async function zoomed($: Engine, row: Awaited<ReturnType<typeof mountRow>>, button: string) {
  await row.press({ key: button })
  const pane = await mountZoomPane($)
  const shown = await texts(pane)
  await pane.unmount()

  return shown
}

test('the viewer gallery identity opens each picture of a collapsed group by name when the second call finishes before the first', async ($, on) => {
  answerZoomOpen(on)
  engineGroup(on)
  const partly = await mountGroup($, 'grp', [{ id: 'toolu_a', name: 'a.png', isDone: false }, { id: 'toolu_b', name: 'b.png', isDone: true }])

  expect(await zoomed($, partly, 'zoom-0')).toEqual(expect.arrayContaining(['b.png', '1 of 1']))
  await partly.unmount()
  const whole = await mountGroup($, 'grp', [{ id: 'toolu_a', name: 'a.png', isDone: true }, { id: 'toolu_b', name: 'b.png', isDone: true }])

  expect(await zoomed($, whole, 'zoom-0')).toEqual(expect.arrayContaining(['a.png', '2 of 2']))
  expect(await zoomed($, whole, 'zoom-1')).toEqual(expect.arrayContaining(['b.png', '1 of 2']))
})

test('the viewer gallery identity counts a call once when it is drawn in a collapsed group and as its own rows', async ($, on) => {
  answerZoomOpen(on)
  engineGroup(on)
  engineRow(on)
  await mountGroup($, 'grp', [{ id: 'toolu_a', name: 'a.png', isDone: true }, { id: 'toolu_b', name: 'b.png', isDone: true }])
  const first = await mountRow($, 'toolu_a', readRow('a.png', 400, 400))
  await mountRow($, 'toolu_b', readRow('b.png', 400, 400))

  expect(await zoomed($, first, 'zoom-0')).toEqual(expect.arrayContaining(['a.png', '1 of 2']))
})

test('the viewer gallery identity opens each picture of a group call that carries no tool_use_id by name', async ($, on) => {
  answerZoomOpen(on)
  engineGroup(on)
  const partly = await mountGroup($, 'grp', [{ name: 'a.png', isDone: false }, { name: 'b.png', isDone: true }])

  expect(await zoomed($, partly, 'zoom-0')).toEqual(expect.arrayContaining(['b.png']))
  await partly.unmount()
  const whole = await mountGroup($, 'grp', [{ name: 'a.png', isDone: true }, { name: 'b.png', isDone: true }])

  expect(await zoomed($, whole, 'zoom-0')).toEqual(expect.arrayContaining(['a.png', '2 of 2']))
  expect(await zoomed($, whole, 'zoom-1')).toEqual(expect.arrayContaining(['b.png', '1 of 2']))
})

test('the viewer gallery identity keeps both pictures of one call, each button opening its own', async ($, on) => {
  answerZoomOpen(on)
  engineRow(on)
  const row = await mountRow($, 'toolu_m', mcpRow([400, 400], [400, 400]))

  expect(await zoomed($, row, 'zoom-0')).toEqual(expect.arrayContaining(['mcp__probe__shot image 1', '1 of 2']))
  expect(await zoomed($, row, 'zoom-1')).toEqual(expect.arrayContaining(['mcp__probe__shot image 2', '2 of 2']))
})

const FULL_LABELS = ['next', 'prev', 'fit/fill', 'reset', 'left', 'down', 'up', 'right']
const SHORT_LABELS = ['›', '‹', '⤢', '↺', '←', '↓', '↑', '→']
const HOTKEYS = ['n', 'p', 'f', 'r', 'h', 'j', 'k', 'l']

/** The cells the key line draws: a plain Button draws its hotkey, a colon, a space and its label; the Boxes' gap lies between the items. */
async function keyLine(pane: Awaited<ReturnType<typeof mountZoomPane>>) {
  const buttons = await pane.findAll({ type: 'Button' })
  const wheel = (await pane.findAll({ type: 'Text' })).filter(node => node.text === 'wheel zoom')
  const gap = ((await pane.find({ key: 'view-keys' }))?.props.gap as number | undefined) ?? 0
  const widths = [...buttons.map(node => `${String(node.props.hotkey)}: ${node.text}`.length), ...wheel.map(node => node.text.length)]

  return {
    labels: buttons.map(node => node.text),
    hotkeys: buttons.map(node => node.props.hotkey),
    width: widths.reduce((sum, width) => sum + width, 0) + gap * (widths.length - 1),
  }
}

/** Opens the pane on a picture, then draws it in a body `columns` wide, and reads its key line. */
async function keysAt($: Engine, on: On, columns: number) {
  const { pane } = await openPicture($, on, { width: 16, height: 8, columns })

  return keyLine(pane)
}

test('the viewer head and keys draws the full labels in a body of 120 columns', async ($, on) => {
  const line = await keysAt($, on, 120)

  expect(line.labels).toEqual(FULL_LABELS)
  expect(line.hotkeys).toEqual(HOTKEYS)
})

test('the viewer head and keys draws the short labels in a body of 40 columns', async ($, on) => {
  const line = await keysAt($, on, 40)

  expect(line.labels).toEqual(SHORT_LABELS)
  expect(line.hotkeys).toEqual(HOTKEYS)
})

test('the viewer head and keys draws the full labels in a body as wide as the full line and the short ones one column narrower', async ($, on) => {
  const { pane } = await openPicture($, on, { width: 16, height: 8, columns: 120 })
  const { width } = await keyLine(pane)
  await pane.unmount()
  const exact = await mountRoomyPane($, width, 22)

  expect((await keyLine(exact)).labels).toEqual(FULL_LABELS)
  await exact.unmount()

  expect((await keyLine(await mountRoomyPane($, width - 1, 22))).labels).toEqual(SHORT_LABELS)
})

for (const columns of [40, 60, 85, 86, 87, 120, 255]) {
  test(`the viewer head and keys keeps all eight hotkeys and a key line no wider than a body of ${columns} columns`, async ($, on) => {
    const line = await keysAt($, on, columns)

    expect(line.hotkeys).toEqual(HOTKEYS)
    expect(line.width).toBeLessThanOrEqual(columns)
  })
}

test('the viewer head and keys reads name · 1 of N · esc across the pane head', async ($, on) => {
  const { pane } = await openPicture($, on, { width: 16, height: 8 })
  const head = (await texts(pane)).slice(0, 5)

  expect(head.join(' ')).toBe('pic.png · 1 of 1 · esc')
})

type Frame = { rgba: string; width: number; height: number }
type Swap = { key: string; source: Frame; columns?: number; rows?: number }

const STAGE = { width: 40, height: 20 }
// A wheel tick at the middle of the stage; the picture area starts one row under the pane's head.
const MIDDLE = { column: 20, row: 11 }
const CORNER = { column: 39, row: 20 }
const WHEEL_REST = 150

/** A RGBA raster whose red and green channels hold each pixel's column and row, opaque, so a frame names the pixels it took. */
function coordinateRaster(width: number, height: number) {
  const bytes = new Uint8Array(width * height * 4)
  for (let pixel = 0; pixel < width * height; pixel += 1) bytes.set([(pixel % width) % 256, Math.floor(pixel / width) % 256, 0, 255], pixel * 4)

  return base64Of(bytes)
}

const bytesOf = (frame: Frame) => Uint8Array.from(atob(frame.rgba), char => char.charCodeAt(0))

/** The pixel at `column`, `row` of `frame` as `[r, g, b, a]`. */
const pixelOf = (frame: Frame, column: number, row: number) => Array.from(bytesOf(frame).subarray((row * frame.width + column) * 4, (row * frame.width + column) * 4 + 4))

/** What the host sees of the pane: the transcript rows drawn again, the pictures swapped in and the waits asked of the clock, the clock held for the test to move. */
function watchHost(on: On, deny?: string) {
  const redraws: string[] = []
  const swaps: Swap[] = []
  on('ui.render', (_, e, next) => (redraws.push(String(e.requestId)), next(e)))
  on('ui.blit', (_, e) => {
    swaps.push(e as Swap)

    return { value: deny === undefined ? {} : { deny } }
  })
  const clock = mock.clock(on)

  return { redraws, swaps, clock }
}

/** Opens a decoded `width` by `height` picture in a pane whose picture area is 40 by 20 cells, the host watched from before the first drawing. */
async function openWatched($: Engine, on: On, { width, height, deny }: { width: number; height: number; deny?: string }) {
  const host = watchHost(on, deny)
  answerZoomOpen(on)
  engineRow(on)
  answerHost(on, { printed: `${width} ${height}`, scratch: coordinateRaster(width, height), files: { '/repo/pic.png': pngBase64(width, height) } })
  const row = await mountRow($, 'toolu_1', readRow('pic.png', width, height))
  await row.press({ key: ZOOM_BUTTON })
  const pane = await mountRoomyPane($, STAGE.width, STAGE.height + 2)
  const drawn = host.redraws.length
  host.redraws.length = 0

  return { ...host, pane, drawn }
}

const tick = ($: Engine, by: number, pointer = MIDDLE) =>
  $.ui.scroll({ component: 'Pane', requestId: ZOOM_PANE, offset: 0, by, bodyRows: STAGE.height + 2, contentRows: STAGE.height + 2, origin: { kind: 'person' }, pointer } as never)

test('the zoom pane swaps the picture once for each wheel tick, on the pane\'s own Image, and draws no row again', async ($, on) => {
  const { pane, swaps, redraws } = await openWatched($, on, { width: 400, height: 200 })
  const image = await pane.find({ type: 'Image' })
  for (let count = 0; count < 10; count += 1) await tick($, -1)

  expect(redraws).toEqual([])
  expect(swaps).toHaveLength(10)
  expect(new Set(swaps.map(swap => swap.key))).toEqual(new Set([image?.key]))
  expect(image?.key).toEqual(expect.any(String))
})

test('the zoom pane swaps a wheel tick at half the width and height of the swap that follows when the wheel rests', async ($, on) => {
  const { pane, swaps, clock } = await openWatched($, on, { width: 400, height: 200 })
  await tick($, -1)
  await clock.advance(WHEEL_REST)
  const [moving, resting] = swaps

  expect(swaps).toHaveLength(2)
  expect(Math.abs((moving?.source.width ?? 0) * 2 - (resting?.source.width ?? 0))).toBeLessThanOrEqual(2)
  expect(Math.abs((moving?.source.height ?? 0) * 2 - (resting?.source.height ?? 0))).toBeLessThanOrEqual(2)
  expect(await pane.find({ type: 'Image' })).toBeDefined()
})

test('the zoom pane swaps the full resolution picture only once the wheel has rested about 150 ms', async ($, on) => {
  const { swaps, clock } = await openWatched($, on, { width: 400, height: 200 })
  await tick($, -1)
  await clock.advance(WHEEL_REST - 1)

  expect(swaps).toHaveLength(1)
  await clock.advance(1)

  expect(swaps).toHaveLength(2)
  await clock.advance(1000)

  expect(swaps).toHaveLength(2)
})

test('the zoom pane swaps one full resolution picture for ten wheel ticks that come before the wheel rests', async ($, on) => {
  const { swaps, clock, redraws } = await openWatched($, on, { width: 400, height: 200 })
  for (let count = 0; count < 10; count += 1) {
    await tick($, -1)
    await clock.advance(WHEEL_REST - 50)
  }

  expect(swaps).toHaveLength(10)
  await clock.advance(WHEEL_REST)

  expect(swaps).toHaveLength(11)
  expect(Math.abs((swaps[10]?.source.width ?? 0) - (swaps[9]?.source.width ?? 0) * 2)).toBeLessThanOrEqual(2)
  expect(redraws).toEqual([])
})

test('the zoom pane swaps one full resolution picture for each view key and draws no row again', async ($, on) => {
  const { pane, swaps, redraws } = await openWatched($, on, { width: 400, height: 200 })
  for (let count = 0; count < 4; count += 1) await tick($, -1)
  const moving = swaps.length
  const sizes: number[][] = []
  for (const key of [FIT, PAN.h, PAN.j, PAN.k, PAN.l, RESET]) {
    const before = swaps.length
    await pane.press({ key })
    sizes.push([swaps.length - before])
  }

  expect(sizes).toEqual([[1], [1], [1], [1], [1], [1]])
  expect(swaps).toHaveLength(moving + 6)
  expect(redraws).toEqual([])
})

test('the zoom pane swaps the whole picture with its full resolution on f and on r, with no wait for the wheel', async ($, on) => {
  const { pane, swaps } = await openWatched($, on, { width: 400, height: 200 })
  await pane.press({ key: FIT })
  const filled = swaps.at(-1)
  await pane.press({ key: RESET })
  const whole = swaps.at(-1)

  expect(swaps).toHaveLength(2)
  expect(filled?.source).toMatchObject({ width: 200, height: 200 })
  expect(whole?.source).toMatchObject({ width: 400, height: 400 })
})

test('the zoom pane swaps a picture that keeps the cells of the stage from the fitted view to the deepest zoom', async ($, on) => {
  const { pane, swaps, redraws } = await openWatched($, on, { width: 400, height: 200 })
  const drawn = async () => {
    const props = (await pane.find({ type: 'Image' }))?.props

    return { columns: props?.columns, rows: props?.rows }
  }
  const fitted = await drawn()
  for (let count = 0; count < 20; count += 1) await tick($, -1)
  await pane.press({ key: FIT })

  expect(fitted).toMatchObject({ columns: STAGE.width, rows: STAGE.height })
  expect(await drawn()).toMatchObject({ columns: STAGE.width, rows: STAGE.height })
  expect(swaps.length).toBeGreaterThan(0)
  expect(swaps.every(swap => swap.columns === undefined && swap.rows === undefined)).toBe(true)
  expect(redraws).toEqual([])
})

test('the zoom pane swaps a denied wheel tick for one drawing again and asks no later swap', async ($, on) => {
  const { pane, swaps, redraws, clock } = await openWatched($, on, { width: 16, height: 8, deny: 'not mounted' })
  await pane.press({ key: FIT })
  const refused = swaps.at(-1)

  expect(redraws.length).toBeGreaterThan(0)
  expect(redraws.every(id => id === 'toolu_1')).toBe(true)
  const afterKey = redraws.length
  await tick($, -1)
  await clock.advance(WHEEL_REST * 2)

  expect(redraws).toHaveLength(afterKey + 1)
  expect(swaps).toHaveLength(2)
  expect(refused?.source).toMatchObject({ width: 8, height: 8 })
})

test('the zoom pane swaps a denied key press for one drawing again of the same view the key chose', async ($, on) => {
  const { pane, swaps, redraws } = await openWatched($, on, { width: 16, height: 8, deny: 'another size' })
  await pane.press({ key: FIT })
  const refused = swaps.at(-1)
  const image = (await pane.find({ type: 'Image' }))?.props

  expect(redraws).toHaveLength(1)
  expect(image?.source).toEqual(refused?.source)
})

test('the zoom pane swaps no picture on opening and on n and p, which draw the pane again', async ($, on) => {
  const host = watchHost(on)
  answerZoomOpen(on)
  engineRow(on)
  answerHost(on, { printed: '16 8', scratch: coordinateRaster(16, 8), files: { '/repo/a.png': pngBase64(16, 8), '/repo/b.png': pngBase64(16, 8) } })
  const first = await mountRow($, 'toolu_a', readRow('a.png', 16, 8))
  await mountRow($, 'toolu_b', readRow('b.png', 16, 8))
  host.redraws.length = 0
  await first.press({ key: ZOOM_BUTTON })
  const pane = await mountRoomyPane($, STAGE.width, STAGE.height + 2)

  expect(host.redraws.length).toBeGreaterThan(0)
  host.redraws.length = 0
  await pane.press({ key: NEXT })
  expect(host.redraws.length).toBeGreaterThan(0)
  host.redraws.length = 0
  await pane.press({ key: PREV })

  expect(host.redraws.length).toBeGreaterThan(0)
  expect(host.swaps).toEqual([])
})

test('the zoom pane swaps no picture for a wheel tick before the original has decoded: the pane keeps what it draws', async ($, on) => {
  const host = watchHost(on)
  on('ui.scroll', () => ({ value: {} }) as never)
  answerZoomOpen(on)
  engineRow(on)
  let release = () => {}
  const hold = new Promise<void>(resolve => (release = resolve))
  answerHost(on, { printed: '16 8', scratch: coordinateRaster(16, 8), files: { '/repo/pic.png': pngBase64(16, 8) }, hold })
  const row = await mountRow($, 'toolu_1', readRow('pic.png', 16, 8))
  const pressing = row.press({ key: ZOOM_BUTTON })
  const pane = await mountRoomyPane($, STAGE.width, STAGE.height + 2)
  const before = (await pane.find({ type: 'Image' }))?.props
  await tick($, -1)
  const during = (await pane.find({ type: 'Image' }))?.props
  const swapped = [...host.swaps]
  release()
  await pressing

  expect(swapped).toEqual([])
  expect(during).toEqual(before)
})

test('the zoom pane swaps one full resolution picture for a view key pressed before the wheel has rested, and none when the wheel would have fired', async ($, on) => {
  const { pane, swaps, clock } = await openWatched($, on, { width: 400, height: 200 })
  await tick($, -1)
  await pane.press({ key: FIT })
  const [, keyed] = swaps
  await clock.advance(WHEEL_REST * 2)

  expect(swaps).toHaveLength(2)
  expect([keyed?.source.width, keyed?.source.height]).toEqual([400, 400])
})

test('the zoom pane swaps no picture for the wheel after n, which draws the next picture with its own drawing', async ($, on) => {
  const host = watchHost(on)
  answerZoomOpen(on)
  engineRow(on)
  answerHost(on, { printed: '400 200', scratch: coordinateRaster(400, 200), files: { '/repo/a.png': pngBase64(400, 200), '/repo/b.png': pngBase64(400, 200) } })
  const first = await mountRow($, 'toolu_a', readRow('a.png', 400, 200))
  await mountRow($, 'toolu_b', readRow('b.png', 400, 200))
  await first.press({ key: ZOOM_BUTTON })
  const pane = await mountRoomyPane($, STAGE.width, STAGE.height + 2)
  await tick($, -1)
  const swapped = host.swaps.length
  host.redraws.length = 0
  await pane.press({ key: NEXT })
  const moved = host.redraws.length
  await host.clock.advance(WHEEL_REST * 2)

  expect(moved).toBeGreaterThan(0)
  expect(host.swaps).toHaveLength(swapped)
  expect(host.redraws).toHaveLength(moved)
})

test('the crop at full resolution is the source pixels it covers, byte for byte', async ($, on) => {
  const { pane, swaps } = await openWatched($, on, { width: 16, height: 8 })
  await pane.press({ key: FIT })
  const frame = swaps.at(-1)?.source as Frame
  const expected = Array.from({ length: 8 * 8 }, (_, pixel) => [4 + (pixel % 8), Math.floor(pixel / 8), 0, 255]).flat()

  expect(frame).toMatchObject({ width: 8, height: 8 })
  expect(Array.from(bytesOf(frame))).toEqual(expected)
})

test('the crop sampled every 2 pixels is every second pixel of every second row of the crop at full resolution', async ($, on) => {
  const { pane, swaps, clock } = await openWatched($, on, { width: 16, height: 8 })
  await pane.press({ key: FIT })
  await tick($, -1)
  await clock.advance(WHEEL_REST)
  const [moving, resting] = [swaps.at(-2)?.source as Frame, swaps.at(-1)?.source as Frame]
  const sampled = Array.from({ length: moving.height }, (_, row) => Array.from({ length: moving.width }, (_, column) => pixelOf(moving, column, row)))
  const everySecond = Array.from({ length: moving.height }, (_, row) => Array.from({ length: moving.width }, (_, column) => pixelOf(resting, column * 2, row * 2)))

  expect(resting).toMatchObject({ width: 6, height: 6 })
  expect(moving).toMatchObject({ width: 3, height: 3 })
  expect(sampled).toEqual(everySecond)
})

for (const [shape, width, height] of [['wide', 16, 8], ['tall', 8, 16]] as const) {
  test(`the crop of a ${shape} picture sits inside a frame of the stage's aspect, centered with transparent pixels around it`, async ($, on) => {
    const { pane } = await openWatched($, on, { width, height })
    const frame = (await pane.find({ type: 'Image' }))?.props.source as Frame
    const rect = layoutView({ source: { width, height }, stage: STAGE, cellAspect: CELL_ASPECT }, initialView({ width, height })).rect
    const cellWidth = frame.width / STAGE.width
    const cellHeight = frame.height / STAGE.height
    const covered = (column: number, row: number) => pixelOf(frame, column, row)[3] === 255

    expect(Math.abs(frame.width / frame.height - STAGE.width / (STAGE.height * CELL_ASPECT))).toBeLessThan(0.05)
    const columns = Array.from({ length: frame.width }, (_, column) => column).filter(column => covered(column, Math.floor(frame.height / 2)))
    const rows = Array.from({ length: frame.height }, (_, row) => row).filter(row => covered(Math.floor(frame.width / 2), row))

    expect(columns).toHaveLength(width)
    expect(rows).toHaveLength(height)
    expect(columns[0]).toBe(Math.round(rect.left * cellWidth))
    expect(rows[0]).toBe(Math.round(rect.top * cellHeight))
    const outside = Array.from({ length: frame.width * frame.height }, (_, pixel) => pixelOf(frame, pixel % frame.width, Math.floor(pixel / frame.width))).filter(([, , , alpha]) => alpha !== 255)

    expect(outside.every(bytes => bytes.every(byte => byte === 0))).toBe(true)
  })
}

for (const [shape, width, height] of [['wide', 2100, 300], ['tall', 300, 2100]] as const) {
  test(`the crop of a ${shape} picture larger than 2048 on one side stays within 2 MiB and 2048 on a side, in every frame`, async ($, on) => {
    const { pane, swaps } = await openWatched($, on, { width, height })
    const rested = async () => (await pane.find({ type: 'Image' }))?.props.source as Frame
    await pane.press({ key: FIT })
    await pane.press({ key: RESET })
    const frames = [await rested(), ...swaps.map(swap => swap.source)]

    expect(frames.length).toBeGreaterThanOrEqual(3)
    for (const frame of frames) {
      expect(frame.width).toBeLessThanOrEqual(2048)
      expect(frame.height).toBeLessThanOrEqual(2048)
      expect(frame.width * frame.height * 4).toBeLessThanOrEqual(2 * 1024 * 1024)
      expect(bytesOf(frame)).toHaveLength(frame.width * frame.height * 4)
    }
  })
}

test('the crop of an odd sized picture at its right and bottom edge reads no pixel outside the picture', async ($, on) => {
  const { swaps, clock } = await openWatched($, on, { width: 17, height: 9 })
  for (let count = 0; count < 6; count += 1) {
    await tick($, -1, CORNER)
    await clock.advance(WHEEL_REST)
  }
  const placed = swaps.map(swap => swap.source).map(frame => {
    const covered = Array.from({ length: frame.width * frame.height }, (_, pixel) => ({ column: pixel % frame.width, row: Math.floor(pixel / frame.width) })).filter(({ column, row }) => pixelOf(frame, column, row)[3] === 255)
    const first = covered[0] ?? { column: 0, row: 0 }
    const [x0, y0] = pixelOf(frame, first.column, first.row)
    const [next] = pixelOf(frame, first.column + 1, first.row)
    // Pixels a step apart: the distance between neighbours, which a frame one pixel wide has none of.
    const step = covered.some(({ column, row }) => column === first.column + 1 && row === first.row) ? (next ?? 0) - (x0 ?? 0) : 1

    return { frame, covered, first, step, x0: x0 ?? -1, y0: y0 ?? -1 }
  })

  expect(placed).toHaveLength(12)
  for (const { frame, covered, first, step, x0, y0 } of placed) {
    for (const { column, row } of covered) {
      const [x, y] = pixelOf(frame, column, row)

      expect(x).toBe(x0 + (column - first.column) * step)
      expect(y).toBe(y0 + (row - first.row) * step)
      expect(x).toBeLessThan(17)
      expect(y).toBeLessThan(9)
    }
  }
})

type Point = { x: number; y: number }

/** A left-button drag over the pane's Client: the button goes down at `from`, the pointer moves through `via` and the button comes up at the last of them. */
async function dragOver(pane: Awaited<ReturnType<typeof mountRoomyPane>>, from: Point, via: Point[], button: 'left' | 'right' = 'left') {
  await pane.pointer({ type: 'down', ...from, button })
  for (const point of via) await pane.pointer({ type: 'move', ...point, button })
  const last = via.at(-1) ?? from
  await pane.pointer({ type: 'up', ...last, button })
}

/** `count` steps of `step` cells from `from`. */
const stepsFrom = (from: Point, step: Point, count: number): Point[] => Array.from({ length: count }, (_, index) => ({ x: from.x + step.x * (index + 1), y: from.y + step.y * (index + 1) }))

/** The column and the row of the picture's pixel in the frame's top left corner. */
const cornerOf = (frame: Frame) => {
  const [column, row] = pixelOf(frame, 0, 0)

  return { left: column, top: row }
}

const FROM = { x: 10, y: 5 }

/** A 400 by 200 picture filled in the stage: a crop 200 pixels wide with its left edge at 100, 5 pixels to a cell. */
async function openFilledWide($: Engine, on: On) {
  const opened = await openWatched($, on, { width: 400, height: 200 })
  await opened.pane.press({ key: FIT })
  opened.swaps.length = 0
  opened.redraws.length = 0

  return opened
}

test('the zoom pane drag pans the picture with the pointer along the row, one half resolution swap for each move and a full resolution one on release', async ($, on) => {
  const { pane, swaps, redraws } = await openFilledWide($, on)
  await dragOver(pane, FROM, stepsFrom(FROM, { x: 1, y: 0 }, 5))

  expect(swaps.map(swap => swap.source.width)).toEqual([100, 100, 100, 100, 100, 200])
  expect(swaps.map(swap => cornerOf(swap.source).left)).toEqual([95, 90, 85, 80, 75, 75])
  expect(redraws).toEqual([])
})

test('the zoom pane drag pans the picture with the pointer down the column', async ($, on) => {
  const { pane, swaps, redraws } = await openWatched($, on, { width: 200, height: 400 })
  await pane.press({ key: FIT })
  swaps.length = 0
  redraws.length = 0
  await dragOver(pane, FROM, stepsFrom(FROM, { x: 0, y: 1 }, 5))

  expect(swaps.map(swap => swap.source.height)).toEqual([100, 100, 100, 100, 100, 200])
  expect(swaps.map(swap => cornerOf(swap.source).top)).toEqual([90, 80, 70, 60, 50, 50])
  expect(redraws).toEqual([])
})

test('the zoom pane drag pans the other way when the pointer goes back', async ($, on) => {
  const { pane, swaps } = await openFilledWide($, on)
  await dragOver(pane, FROM, [...stepsFrom(FROM, { x: 1, y: 0 }, 3), ...stepsFrom(FROM, { x: -1, y: 0 }, 2)])

  expect(swaps.map(swap => cornerOf(swap.source).left)).toEqual([95, 90, 85, 105, 110, 110])
})

test('the zoom pane drag leaves the whole picture where it is at fit', async ($, on) => {
  const { pane, swaps } = await openWatched($, on, { width: 400, height: 200 })
  const whole = (await pane.find({ type: 'Image' }))?.props.source as Frame
  await dragOver(pane, FROM, stepsFrom(FROM, { x: 1, y: 1 }, 5))
  const shown = (await pane.find({ type: 'Image' }))?.props.source as Frame
  const sameAsWhole = (frame: Frame) => ({ width: frame.width, height: frame.height, unchanged: frame.rgba === whole.rgba })

  expect(swaps).toHaveLength(1)
  expect(swaps.map(swap => sameAsWhole(swap.source))).toEqual(swaps.map(() => ({ width: whole.width, height: whole.height, unchanged: true })))
  expect(sameAsWhole(shown)).toEqual({ width: whole.width, height: whole.height, unchanged: true })
})

test('the zoom pane drag stops at the picture\'s edge on each side', async ($, on) => {
  const { pane, swaps } = await openFilledWide($, on)
  await dragOver(pane, { x: 0, y: 5 }, [{ x: 39, y: 5 }])
  await dragOver(pane, { x: 39, y: 5 }, [{ x: -20, y: 5 }])

  expect(swaps.map(swap => cornerOf(swap.source).left)).toEqual([0, 0, 200, 200])
})

test('the zoom pane drag keeps panning when the held pointer leaves the region on either side', async ($, on) => {
  const { pane, swaps } = await openFilledWide($, on)
  await dragOver(pane, { x: 2, y: 5 }, [{ x: -8, y: 5 }])
  await dragOver(pane, { x: 38, y: 5 }, [{ x: 48, y: 5 }])

  expect(swaps.map(swap => cornerOf(swap.source).left)).toEqual([150, 150, 100, 100])
})

test('the zoom pane drag pans nothing for a hover without a button and for a drag with the right button', async ($, on) => {
  const { pane, swaps, redraws } = await openFilledWide($, on)
  for (const point of stepsFrom(FROM, { x: 1, y: 0 }, 3)) await pane.pointer({ type: 'move', ...point })
  await dragOver(pane, FROM, stepsFrom(FROM, { x: 1, y: 0 }, 3), 'right')

  expect(swaps).toEqual([])
  expect(redraws).toEqual([])
})

test('the zoom pane drag pans from the view each drag began at', async ($, on) => {
  const { pane, swaps } = await openFilledWide($, on)
  await dragOver(pane, FROM, stepsFrom(FROM, { x: 1, y: 0 }, 2))
  await dragOver(pane, FROM, stepsFrom(FROM, { x: 1, y: 0 }, 2))

  expect(swaps.map(swap => cornerOf(swap.source).left)).toEqual([95, 90, 90, 85, 80, 80])
})

test('the zoom pane drag leaves the Client without the focus so the wheel and the keys still act', async ($, on) => {
  const { pane, swaps } = await openFilledWide($, on)
  await tick($, -1)
  await pane.press({ key: FIT })
  await pane.press({ key: NEXT })

  expect((await pane.find({ type: 'Client' }))?.props.autoFocus).toBeUndefined()
  expect(swaps).toHaveLength(3)
})

test('the zoom pane drag takes the place of a swap the wheel was waiting to make', async ($, on) => {
  const { pane, swaps, clock } = await openFilledWide($, on)
  await tick($, -1)
  await pane.pointer({ type: 'down', ...FROM, button: 'left' })
  await clock.advance(WHEEL_REST * 2)

  expect(swaps).toHaveLength(1)
})

/** Two 400 by 200 pictures, the first open and filled in the stage (a crop 200 pixels wide with its left edge at 100, 5 pixels to a cell), the swaps and redraws counted from there. */
async function openTwoFilled($: Engine, on: On) {
  const host = watchHost(on)
  answerZoomOpen(on)
  engineRow(on)
  answerHost(on, { printed: '400 200', scratch: coordinateRaster(400, 200), files: { '/repo/a.png': pngBase64(400, 200), '/repo/b.png': pngBase64(400, 200) } })
  const first = await mountRow($, 'toolu_a', readRow('a.png', 400, 200))
  const second = await mountRow($, 'toolu_b', readRow('b.png', 400, 200))
  await first.press({ key: ZOOM_BUTTON })
  const pane = await mountRoomyPane($, STAGE.width, STAGE.height + 2)
  await pane.press({ key: FIT })
  host.swaps.length = 0
  host.redraws.length = 0

  return { ...host, pane, rows: { first, second } }
}

const lefts = (swaps: Swap[]) => swaps.map(swap => cornerOf(swap.source).left)

test('the zoom pane drag pans by the fraction of a cell the terminal reports', async ($, on) => {
  const { pane, swaps } = await openFilledWide($, on)
  await pane.pointer({ type: 'down', x: 10, y: 5, fine: { x: 10, y: 5.5 }, button: 'left' })
  await pane.pointer({ type: 'move', x: 10, y: 5, fine: { x: 10.8, y: 5.5 }, button: 'left' })
  await pane.pointer({ type: 'up', x: 10, y: 5, fine: { x: 10.8, y: 5.5 }, button: 'left' })

  expect(lefts(swaps)).toEqual([96, 96])
})

/** What a Client that has just been drawn posts: it counts its drags from 1, whatever drag the Client before it was at. */
const postDrag = async (pane: Awaited<ReturnType<typeof mountRoomyPane>>, type: string, to: Point, drag = 1) => pane.post({ drag, type, from: FROM, to })

test('the zoom pane drag pans from the view a picture has now when a new drag is numbered as the one it had before the pane moved to another picture', async ($, on) => {
  const { pane, swaps } = await openTwoFilled($, on)
  await postDrag(pane, 'down', FROM)
  await postDrag(pane, 'move', { x: 12, y: 5 })
  await pane.press({ key: NEXT })
  await pane.press({ key: PREV })
  await pane.press({ key: FIT })
  await pane.press({ key: PAN.l })
  swaps.length = 0
  await postDrag(pane, 'down', FROM)
  await postDrag(pane, 'move', { x: 11, y: 5 })

  expect(lefts(swaps)).toEqual([195])
})

test('the zoom pane drag pans from the view a picture has now when a new drag is numbered as the one it had before the pane opened a picture', async ($, on) => {
  const { pane, swaps, rows } = await openTwoFilled($, on)
  await postDrag(pane, 'down', FROM)
  await postDrag(pane, 'move', { x: 12, y: 5 })
  await rows.second.press({ key: ZOOM_BUTTON })
  await rows.first.press({ key: ZOOM_BUTTON })
  await pane.press({ key: FIT })
  await pane.press({ key: PAN.l })
  swaps.length = 0
  await postDrag(pane, 'down', FROM)
  await postDrag(pane, 'move', { x: 11, y: 5 })

  expect(lefts(swaps)).toEqual([195])
})

test('the zoom pane drag pans from the view the last drag left when a new drag is numbered as it was', async ($, on) => {
  const { pane, swaps } = await openFilledWide($, on)
  const [first, second] = stepsFrom(FROM, { x: 1, y: 0 }, 2)
  await postDrag(pane, 'down', FROM)
  await postDrag(pane, 'move', second!)
  await postDrag(pane, 'up', second!)
  await postDrag(pane, 'down', FROM)
  await postDrag(pane, 'move', first!)
  await postDrag(pane, 'up', first!)

  expect(lefts(swaps)).toEqual([90, 90, 85, 85])
})

test('the zoom pane drag pans nothing for a move without a button, ends there, and pans again from a new press', async ($, on) => {
  const { pane, swaps } = await openFilledWide($, on)
  const [first, second, third, fourth] = stepsFrom(FROM, { x: 1, y: 0 }, 4)
  await pane.pointer({ type: 'down', ...FROM, button: 'left' })
  await pane.pointer({ type: 'move', ...first!, button: 'left' })
  await pane.pointer({ type: 'move', ...second! })
  await pane.pointer({ type: 'move', ...third!, button: 'left' })
  await pane.pointer({ type: 'up', ...fourth!, button: 'left' })

  expect(lefts(swaps)).toEqual([95, 95])
  expect(swaps.map(swap => swap.source.width)).toEqual([100, 200])
  await dragOver(pane, FROM, [first!])

  expect(lefts(swaps)).toEqual([95, 95, 90, 90])
})

test('the zoom pane drag takes a message after the drag ended for a new drag from the view then showing', async ($, on) => {
  const { pane, swaps } = await openFilledWide($, on)
  const [first, second] = stepsFrom(FROM, { x: 1, y: 0 }, 2)
  await postDrag(pane, 'down', FROM)
  await postDrag(pane, 'move', second!)
  await postDrag(pane, 'end', second!)
  await postDrag(pane, 'move', first!)

  expect(lefts(swaps)).toEqual([90, 90, 85])
})

test('the zoom pane drag pans from the zoomed view, by the move since the tick, when the wheel turns while the button is held', async ($, on) => {
  const { pane, swaps } = await openFilledWide($, on)
  const [first, second, third] = stepsFrom(FROM, { x: 1, y: 0 }, 3)
  await pane.pointer({ type: 'down', ...FROM, button: 'left' })
  await pane.pointer({ type: 'move', ...first!, button: 'left' })
  swaps.length = 0
  await tick($, -1)
  await pane.pointer({ type: 'move', ...second!, button: 'left' })
  await pane.pointer({ type: 'move', ...third!, button: 'left' })
  const [zoomedLeft] = lefts(swaps)

  expect(swaps.map(swap => swap.source.width)).toEqual([80, 80, 80])
  expect(zoomedLeft).toBeGreaterThan(100)
  expect(lefts(swaps)).toEqual([zoomedLeft, (zoomedLeft ?? 0) - 4, (zoomedLeft ?? 0) - 8])
})

test('the zoom pane drag pans from the view a key gave it, by the move since the key, when the key is pressed while the button is held', async ($, on) => {
  const { pane, swaps } = await openFilledWide($, on)
  const [first, second] = stepsFrom(FROM, { x: 1, y: 0 }, 2)
  await pane.pointer({ type: 'down', ...FROM, button: 'left' })
  await pane.pointer({ type: 'move', ...first!, button: 'left' })
  await pane.press({ key: PAN.l })
  await pane.pointer({ type: 'move', ...second!, button: 'left' })

  expect(lefts(swaps)).toEqual([95, 195, 190])
  expect(swaps.map(swap => swap.source.width)).toEqual([100, 200, 100])
})

test('the zoom pane drag lays its Client over the whole picture area', async ($, on) => {
  const { pane } = await openFilledWide($, on)

  expect((await pane.find({ type: 'Client' }))?.props).toMatchObject({ width: STAGE.width, height: STAGE.height })
})

test('the zoom pane drag pans nothing and swaps nothing for a message that is not a drag', async ($, on) => {
  const { pane, swaps, redraws } = await openFilledWide($, on)
  const cell = { x: 12, y: 5 }
  const malformed: JsonValue[] = [
    { drag: 1, type: 'move', from: FROM, to: { x: null, y: 5 } },
    { drag: 1, type: 'move', from: { x: null, y: 5 }, to: cell },
    { drag: 1, type: 'move', from: FROM, to: { x: 12 } },
    { drag: 1, type: 'move', from: FROM },
    { drag: 1, type: 'move', to: cell },
    { drag: 1, from: FROM, to: cell },
    { type: 'move', from: FROM, to: cell },
    { drag: '1', type: 'move', from: FROM, to: cell },
    { drag: 1, type: 'drop', from: FROM, to: cell },
    { drag: 1, type: 'move', from: 'here', to: cell },
    [FROM, cell],
    'move',
  ]
  for (const data of malformed) await pane.post(data)

  expect(swaps).toEqual([])
  expect(redraws).toEqual([])
})
