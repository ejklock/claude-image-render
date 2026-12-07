/**
 * The geometry of the zoom pane's picture: which part of it shows, where it lands in the stage, and how a wheel tick
 * zooms around the pointer.
 *
 * Ported from opencode's `packages/tui/src/component/media/zoom.ts` (anomalyco/opencode, branch dev), MIT License,
 * Copyright (c) 2025 opencode. The actual-size step is left out: the mods API reports no cell size in pixels.
 */
export type Size = Readonly<{ width: number; height: number }>
type Point = Readonly<{ x: number; y: number }>
type Region = Readonly<{ left: number; top: number; width: number; height: number }>

/** The source shown in a stage of cells, each `cellAspect` times taller than wide. */
export type ZoomGeometry = Readonly<{ source: Size; stage: Size; cellAspect: number }>

/** Zoom 1 fits the whole source in the stage; `x` and `y` are the source pixel at the center of the view. */
export type ZoomView = Readonly<{ zoom: number; x: number; y: number }>

/** `crop` is whole source pixels inside the source; `rect` the cells it covers; `scale` columns per source pixel. */
export type ZoomLayout = Readonly<{ view: ZoomView; crop: Region; rect: Region; scale: number }>

export const MAX_ZOOM = 32

/** The factor one wheel tick zooms by. */
export const WHEEL_STEP = 1.25

/** How many times taller than wide a terminal cell is. */
export const CELL_ASPECT = 2

// A product this close to 1 is 1: steps of different sizes multiply back to it only within rounding.
const UNIT_TOLERANCE = 1e-9

/**
 * The view that fits the whole source in the stage.
 *
 * @param {Size} source - The picture's size in pixels.
 * @returns {ZoomView} Zoom 1, centered.
 */
export function initialView(source: Size): ZoomView {
  return { zoom: 1, x: source.width / 2, y: source.height / 2 }
}

/**
 * Where the view lands: the zoom clamped, the center moved so the crop stays inside the source, the crop in whole
 * pixels, and the cells it fills. Zooming past the fitted size first grows the picture to fill the stage, then crops it.
 *
 * @param {ZoomGeometry} geometry - The source and the stage.
 * @param {ZoomView} view - The view to lay out.
 * @returns {ZoomLayout} The view as clamped, its crop and the cells the crop covers.
 */
export function layoutView(geometry: ZoomGeometry, view: ZoomView): ZoomLayout {
  const { source, stage, cellAspect } = geometry
  const zoom = clamp(view.zoom, 1, MAX_ZOOM)
  const scale = fitScale(geometry) * zoom
  // The source pixels the stage shows: all of the source until it outgrows the stage.
  const exact = { width: Math.min(source.width, stage.width / scale), height: Math.min(source.height, (stage.height * cellAspect) / scale) }
  const x = clamp(view.x, exact.width / 2, source.width - exact.width / 2)
  const y = clamp(view.y, exact.height / 2, source.height - exact.height / 2)
  const width = clamp(Math.round(exact.width), 1, source.width)
  const height = clamp(Math.round(exact.height), 1, source.height)
  const crop = {
    left: clamp(Math.round(x - width / 2), 0, source.width - width),
    top: clamp(Math.round(y - height / 2), 0, source.height - height),
    width,
    height,
  }

  return { view: { zoom, x, y }, crop, rect: fittedRect(stage, crop, cellAspect), scale }
}

/**
 * The view with its zoom multiplied by `factor`, the source pixel under `point` kept where it is.
 *
 * @param {ZoomGeometry} geometry - The source and the stage.
 * @param {ZoomView} view - The view to zoom.
 * @param {number} factor - Above 1 zooms in, below 1 out; the zoom stays from 1 to `MAX_ZOOM`.
 * @param {Point} [point] - The stage cell the zoom keeps still; the stage's center when absent.
 * @returns {ZoomView} The zoomed view, clamped inside the source.
 */
export function zoomAt(geometry: ZoomGeometry, view: ZoomView, factor: number, point?: Point): ZoomView {
  const current = layoutView(geometry, view)
  const pointer = point ?? { x: geometry.stage.width / 2, y: geometry.stage.height / 2 }
  const anchor = sourcePoint(current, pointer, geometry.source)
  const product = current.view.zoom * factor
  const zoom = clamp(Math.abs(product - 1) < UNIT_TOLERANCE ? 1 : product, 1, MAX_ZOOM)
  const scale = fitScale(geometry) * zoom
  // The view's center is drawn at the stage's center, so the anchor sits as far from it as the pointer.
  const x = anchor.x - (pointer.x + 0.5 - geometry.stage.width / 2) / scale
  const y = anchor.y - ((pointer.y + 0.5 - geometry.stage.height / 2) * geometry.cellAspect) / scale

  return layoutView(geometry, { zoom, x, y }).view
}

/**
 * The view moved by whole cells, as dragging the picture does.
 *
 * @param {ZoomGeometry} geometry - The source and the stage.
 * @param {ZoomView} view - The view to move.
 * @param {number} dx - Cells to the right; positive shows more of the picture's left side.
 * @param {number} dy - Cells down; positive shows more of the picture's top.
 * @returns {ZoomView} The moved view, stopped at the picture's edges.
 */
export function panBy(geometry: ZoomGeometry, view: ZoomView, dx: number, dy: number): ZoomView {
  const current = layoutView(geometry, view)
  const x = current.view.x - dx / current.scale
  const y = current.view.y - (dy * geometry.cellAspect) / current.scale

  return layoutView(geometry, { zoom: current.view.zoom, x, y }).view
}

/**
 * The zoom at which the source covers the whole stage.
 *
 * @param {ZoomGeometry} geometry - The source and the stage.
 * @returns {number} 1 when the source already matches the stage's aspect, else the ratio of the two sides' scales, up to `MAX_ZOOM`.
 */
export function fillZoom(geometry: ZoomGeometry): number {
  const columns = geometry.stage.width / geometry.source.width
  const rows = (geometry.stage.height * geometry.cellAspect) / geometry.source.height

  return clamp(Math.max(columns, rows) / Math.min(columns, rows), 1, MAX_ZOOM)
}

/**
 * The source pixel drawn at a stage cell.
 *
 * @param {ZoomLayout} layout - The laid out view.
 * @param {Point} point - The stage cell.
 * @param {Size} source - The picture's size, which the pixel is clamped into.
 * @returns {Point} A position in source pixels, inside the picture.
 */
export function sourcePoint(layout: ZoomLayout, point: Point, source: Size): Point {
  const { rect, crop } = layout

  return {
    x: clamp(crop.left + ((point.x + 0.5 - rect.left) / rect.width) * crop.width, 0, source.width),
    y: clamp(crop.top + ((point.y + 0.5 - rect.top) / rect.height) * crop.height, 0, source.height),
  }
}

/**
 * The stage cell a wheel pointer is over, for `zoomAt` and `sourcePoint`, which count cells from the stage's first one.
 * A pointer outside the stage, over the head or the key line or beside it, is taken to its nearest cell.
 *
 * @param {{ column: number; row: number }} pointer - The pointer's cell, counted from the pane body's left edge and first row.
 * @param {Size} stage - The cells the picture is laid out in.
 * @param {Point} origin - Where the stage's first cell lies in those body cells: the rows of the head above it.
 * @returns {Point} A cell inside the stage.
 */
export function pointerCell(pointer: Readonly<{ column: number; row: number }>, stage: Size, origin: Point): Point {
  return { x: clamp(pointer.column - origin.x, 0, stage.width - 1), y: clamp(pointer.row - origin.y, 0, stage.height - 1) }
}

/** The cells a source region of this size takes in the stage, fitted and centered as an image of `fit` size is. */
function fittedRect(stage: Size, region: Size, cellAspect: number): Region {
  const aspect = (region.width / region.height) * cellAspect
  const rows = Math.min(stage.width / aspect, stage.height)
  const width = Math.max(1, Math.round(aspect * rows))
  const height = Math.max(1, Math.round(rows))

  return { left: Math.floor((stage.width - width) / 2), top: Math.floor((stage.height - height) / 2), width, height }
}

/** Columns per source pixel at zoom 1. */
function fitScale(geometry: ZoomGeometry): number {
  return Math.min(geometry.stage.width / geometry.source.width, (geometry.stage.height * geometry.cellAspect) / geometry.source.height)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
