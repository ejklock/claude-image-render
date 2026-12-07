import { expect, test } from 'claude-code/testing'
import { CELL_ASPECT, fillZoom, initialView, layoutView, MAX_ZOOM, panBy, pointerCell, sourcePoint, WHEEL_STEP, zoomAt } from '../hooks/view'
import type { ZoomGeometry } from '../hooks/view'

const SOURCE = { width: 800, height: 600 }
const STAGE = { width: 100, height: 30 }
const geometry = (source = SOURCE, stage = STAGE): ZoomGeometry => ({ source, stage, cellAspect: CELL_ASPECT })

/** The source pixel drawn at `cell` once `view` is laid out. */
const pixelAt = (g: ZoomGeometry, view: ReturnType<typeof initialView>, cell: { x: number; y: number }) => sourcePoint(layoutView(g, view), cell, g.source)

/** A view already cropped on both axes, where a wheel tick has no fitted picture left to grow. */
const zoomedTwice = (g: ZoomGeometry) => zoomAt(g, initialView(g.source), 2)

const pointers: Array<[string, { x: number; y: number }]> = [
  ['right of centre', { x: 70, y: 10 }],
  ['left of centre', { x: 30, y: 20 }],
  ['near the top', { x: 50, y: 3 }],
]

for (const [title, cell] of pointers) {
  test('the viewer geometry keeps the source pixel under a pointer ' + title + ' within one pixel when zooming in', () => {
    const g = geometry()
    const start = zoomedTwice(g)
    const before = pixelAt(g, start, cell)
    const zoomed = zoomAt(g, start, WHEEL_STEP, cell)
    const after = pixelAt(g, zoomed, cell)

    expect(zoomed.zoom).toBe(2.5)
    expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1)
  })
}

test('the viewer geometry keeps the source pixel under a pointer within one pixel when zooming out', () => {
  const g = geometry()
  const start = zoomAt(g, zoomedTwice(g), 2, { x: 50, y: 15 })
  const cell = { x: 60, y: 22 }
  const before = pixelAt(g, start, cell)
  const zoomed = zoomAt(g, start, 1 / WHEEL_STEP, cell)
  const after = pixelAt(g, zoomed, cell)

  expect(zoomed.zoom).toBe(3.2)
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1)
})

test('the viewer geometry grows a fitted picture to the stage width on the first tick, so only its rows keep the pixel under the pointer', () => {
  const g = geometry()
  const start = initialView(g.source)
  const cell = { x: 70, y: 10 }
  const before = pixelAt(g, start, cell)
  const zoomed = zoomAt(g, start, WHEEL_STEP, cell)
  const { crop } = layoutView(g, zoomed)

  expect(crop).toMatchObject({ left: 0, width: g.source.width })
  expect(crop.height).toBeLessThan(g.source.height)
  expect(Math.abs(pixelAt(g, zoomed, cell).y - before.y)).toBeLessThanOrEqual(1)
})

test('the viewer geometry keeps the crop within a pixel of the top left of the picture when zooming at the stage top left cell of a view panned there', () => {
  const g = geometry()
  const corner = panBy(g, zoomAt(g, initialView(g.source), 4), 100000, 100000)
  const before = pixelAt(g, corner, { x: 0, y: 0 })
  const zoomed = zoomAt(g, corner, WHEEL_STEP, { x: 0, y: 0 })
  const after = pixelAt(g, zoomed, { x: 0, y: 0 })

  const { crop } = layoutView(g, zoomed)

  expect(zoomed.zoom).toBe(5)
  expect(crop.left).toBeLessThanOrEqual(1)
  expect(crop.top).toBeLessThanOrEqual(1)
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1)
})

test('the viewer geometry pins the crop to the bottom right of the picture when zooming at the stage bottom right cell of a view panned there', () => {
  const g = geometry()
  const corner = panBy(g, zoomAt(g, initialView(g.source), 4), -100000, -100000)
  const cell = { x: STAGE.width - 1, y: STAGE.height - 1 }
  const before = pixelAt(g, corner, cell)
  const zoomed = zoomAt(g, corner, WHEEL_STEP, cell)
  const { crop } = layoutView(g, zoomed)
  const after = pixelAt(g, zoomed, cell)

  expect(zoomed.zoom).toBe(5)
  expect(crop.left + crop.width).toBe(g.source.width)
  expect(crop.top + crop.height).toBe(g.source.height)
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1)
})

test('the viewer geometry returns to a zoom of exactly 1 after a tick in and a tick out', () => {
  const g = geometry()
  const zoomedIn = zoomAt(g, initialView(g.source), WHEEL_STEP, { x: 70, y: 10 })

  expect(zoomedIn.zoom).toBe(1.25)
  expect(zoomAt(g, zoomedIn, 1 / WHEEL_STEP, { x: 70, y: 10 }).zoom).toBe(1)
})

test('the viewer geometry never zooms below 1 nor above 32', () => {
  const g = geometry()
  const start = initialView(g.source)
  let view = start
  for (let tick = 0; tick < 40; tick += 1) view = zoomAt(g, view, WHEEL_STEP)

  expect(zoomAt(g, start, 0.5).zoom).toBe(1)
  expect(view.zoom).toBe(MAX_ZOOM)
  expect(MAX_ZOOM).toBe(32)
  expect(zoomAt(g, view, 100).zoom).toBe(32)
})

test('the viewer geometry shows the whole picture at zoom 1', () => {
  for (const source of [SOURCE, { width: 100, height: 900 }, { width: 5, height: 3 }]) {
    const g = geometry(source)

    expect(layoutView(g, initialView(source)).crop).toEqual({ left: 0, top: 0, ...source })
  }
})

test('the viewer geometry fits the picture inside the stage and centres it at zoom 1', () => {
  const { rect } = layoutView(geometry(), initialView(SOURCE))

  expect(rect).toEqual({ left: 10, top: 0, width: 80, height: 30 })
})

test('the viewer geometry fills a 2 to 1 picture at zoom 2 in a stage whose cells hold a square area', () => {
  const g = geometry({ width: 200, height: 100 }, { width: 40, height: 20 })

  expect(fillZoom(g)).toBe(2)
})

test('the viewer geometry fills at zoom 1 a picture whose aspect matches the stage', () => {
  const g = geometry({ width: 200, height: 100 }, { width: 40, height: 10 })

  expect(fillZoom(g)).toBe(1)
})

test('the viewer geometry fills the stage with the crop at the fill zoom', () => {
  const g = geometry({ width: 160, height: 80 }, { width: 100, height: 30 })
  const { crop, rect } = layoutView(g, { ...initialView(g.source), zoom: fillZoom(g) })

  expect(crop.height).toBe(80)
  expect(crop.width).toBeLessThan(160)
  expect(rect).toMatchObject({ left: 0, top: 0, width: 100, height: 30 })
})

test('the viewer geometry stops a pan at each edge', () => {
  const g = geometry()
  const zoomed = zoomAt(g, initialView(g.source), 4, { x: 50, y: 15 })
  const edge = (dx: number, dy: number) => layoutView(g, panBy(g, zoomed, dx * 1000, dy * 1000)).crop

  expect(edge(1, 0).left).toBe(0)
  expect(edge(-1, 0).left + edge(-1, 0).width).toBe(g.source.width)
  expect(edge(0, 1).top).toBe(0)
  expect(edge(0, -1).top + edge(0, -1).height).toBe(g.source.height)
})

test('the viewer geometry moves the crop right when the view is panned by a negative amount of cells', () => {
  const g = geometry()
  const zoomed = zoomAt(g, initialView(g.source), 4, { x: 50, y: 15 })

  expect(layoutView(g, panBy(g, zoomed, -10, 0)).crop.left).toBeGreaterThan(layoutView(g, zoomed).crop.left)
})

test('the viewer geometry clamps the source pixel of a cell beside the drawn picture into the picture', () => {
  const g = geometry()
  const layout = layoutView(g, initialView(g.source))

  expect(sourcePoint(layout, { x: 0, y: 0 }, g.source)).toEqual({ x: 0, y: 10 })
  expect(sourcePoint(layout, { x: STAGE.width - 1, y: STAGE.height - 1 }, g.source)).toEqual({ x: g.source.width, y: 590 })
})

// The picture's stage starts one row under the pane body's first row, where the head is.
const BELOW_HEAD = { x: 0, y: 1 }

test('the viewer geometry maps the pointer on the picture first drawn row to stage row 0 and counts the columns from the body edge', () => {
  expect(pointerCell({ column: 0, row: 1 }, STAGE, BELOW_HEAD)).toEqual({ x: 0, y: 0 })
  expect(pointerCell({ column: 70, row: 11 }, STAGE, BELOW_HEAD)).toEqual({ x: 70, y: 10 })
})

test('the viewer geometry clamps a pointer on the head row to the first stage row, so the zoom anchors on the top of the picture', () => {
  const g = geometry({ width: 800, height: 600 }, { width: 100, height: 30 })
  const start = zoomAt(g, initialView(g.source), 2)
  const cell = pointerCell({ column: 50, row: 0 }, STAGE, BELOW_HEAD)
  const zoomed = zoomAt(g, start, WHEEL_STEP, cell)

  expect(cell).toEqual({ x: 50, y: 0 })
  expect(Math.abs(pixelAt(g, zoomed, cell).y - pixelAt(g, start, cell).y)).toBeLessThanOrEqual(1)
})

test('the viewer geometry clamps a pointer past the right or the bottom edge of the picture area to its last cell', () => {
  expect(pointerCell({ column: 130, row: 11 }, STAGE, BELOW_HEAD)).toEqual({ x: STAGE.width - 1, y: 10 })
  expect(pointerCell({ column: 40, row: 90 }, STAGE, BELOW_HEAD)).toEqual({ x: 40, y: STAGE.height - 1 })
  expect(pointerCell({ column: -3, row: 11 }, STAGE, BELOW_HEAD)).toEqual({ x: 0, y: 10 })
})

test('the viewer geometry keeps the centre source pixel still when the pointer is on the centre of a picture narrower than its pane', () => {
  const g = geometry()
  const centre = pointerCell({ column: 50, row: 1 + 15 }, g.stage, BELOW_HEAD)
  const start = initialView(g.source)
  const zoomed = zoomAt(g, start, WHEEL_STEP, centre)

  expect(layoutView(g, start).rect.width).toBeLessThan(g.stage.width)
  expect(Math.abs(pixelAt(g, zoomed, centre).x - pixelAt(g, start, centre).x)).toBeLessThanOrEqual(1)
  expect(Math.abs(pixelAt(g, zoomed, centre).y - pixelAt(g, start, centre).y)).toBeLessThanOrEqual(1)
})
