import type { Size } from './view'

/** Decoded RGBA pixels, 4 bytes each, row by row. */
export type Raster = { pixels: Uint8Array; width: number; height: number }

export type Crop = { left: number; top: number; width: number; height: number }

/** An `{ rgba }` image source with its size, ready for an `Image`. */
export type RgbaPicture = { rgba: string; width: number; height: number }

// The most an `{ rgba }` source holds decoded: 2 MiB of 4-byte pixels.
const MAX_PIXELS = 524288
// The most pixels an `{ rgba }` source takes on either side.
const MAX_SIDE = 2048
const BINARY_CHUNK = 32768

/** The cells the picture area has and the part of it the crop covers, which is where the crop sits in the frame. */
export type Letterbox = { stage: Size; rect: Crop }

/**
 * The `crop` of `raster` as a frame of the stage's shape: the crop sits where `rect` puts it among the stage's cells and every pixel
 * around it is transparent, so the frame has one size however far the view is zoomed. Sampled every few pixels where the frame
 * holds more than an `{ rgba }` source takes, and `every` times as sparsely again while the view is moving.
 *
 * @param {Raster} raster - The decoded original.
 * @param {Crop} crop - The pixels of the original the view shows, inside it.
 * @param {Letterbox} letterbox - The stage in cells and the cells the crop covers.
 * @param {number} [every] - 1 for every pixel the source takes, 2 for every second one of every second row.
 * @returns {RgbaPicture} The frame: the crop's pixels, copied whole rows at a time where every pixel is taken.
 */
export function cropRaster(raster: Raster, crop: Crop, letterbox: Letterbox, every = 1): RgbaPicture {
  const { stage, rect } = letterbox
  // The pixels the whole stage spans, at the crop's pixels per cell.
  const span = { width: Math.max(crop.width, Math.round((stage.width * crop.width) / rect.width)), height: Math.max(crop.height, Math.round((stage.height * crop.height) / rect.height)) }
  const stride = every * Math.max(1, Math.ceil(Math.sqrt((span.width * span.height) / MAX_PIXELS)), Math.ceil(Math.max(span.width, span.height) / MAX_SIDE))
  const width = Math.max(1, Math.floor(crop.width / stride))
  const height = Math.max(1, Math.floor(crop.height / stride))
  const frame = { width: Math.max(width, Math.round((stage.width * width) / rect.width)), height: Math.max(height, Math.round((stage.height * height) / rect.height)) }
  const left = clamp(Math.round((rect.left * width) / rect.width), 0, frame.width - width)
  const top = clamp(Math.round((rect.top * height) / rect.height), 0, frame.height - height)
  const out = new Uint8Array(frame.width * frame.height * 4)
  if (stride === 1) copyRows(raster, crop, out, { frame, left, top, width, height })
  else sampleRows(raster, crop, out, { frame, left, top, width, height }, stride)

  return { rgba: encodeBase64(out), width: frame.width, height: frame.height }
}

/** Where the crop lands in the frame, and how many pixels of it are taken across and down. */
type Placement = { frame: Size; left: number; top: number; width: number; height: number }

/** Every pixel of the crop, a whole row of it at a time. */
function copyRows(raster: Raster, crop: Crop, out: Uint8Array, placed: Placement): void {
  for (let row = 0; row < placed.height; row += 1) {
    const from = ((crop.top + row) * raster.width + crop.left) * 4
    out.set(raster.pixels.subarray(from, from + placed.width * 4), ((placed.top + row) * placed.frame.width + placed.left) * 4)
  }
}

/** Every `stride`th pixel of every `stride`th row of the crop, read a pixel at a time as one 32-bit word. */
function sampleRows(raster: Raster, crop: Crop, out: Uint8Array, placed: Placement, stride: number): void {
  const source = words(raster.pixels)
  const target = new Uint32Array(out.buffer)
  for (let row = 0; row < placed.height; row += 1) {
    const from = (crop.top + row * stride) * raster.width + crop.left
    const to = (placed.top + row) * placed.frame.width + placed.left
    for (let column = 0; column < placed.width; column += 1) target[to + column] = source[from + column * stride] ?? 0
  }
}

/** The bytes as 32-bit words, in place where they start on a word and copied where they do not. */
function words(bytes: Uint8Array): Uint32Array {
  const aligned = bytes.byteOffset % Uint32Array.BYTES_PER_ELEMENT === 0 ? bytes : bytes.slice()

  return new Uint32Array(aligned.buffer, aligned.byteOffset, aligned.byteLength >> 2)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** The bytes as padded base64: the runtime's own encoder where it has one, else built in slices so a large picture never overflows the call stack. */
function encodeBase64(bytes: Uint8Array): string {
  if (bytes.toBase64 !== undefined) return bytes.toBase64()
  let binary = ''
  for (let start = 0; start < bytes.length; start += BINARY_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(start, start + BINARY_CHUNK))
  }

  return btoa(binary)
}

declare global {
  interface Uint8Array {
    /** Absent from the `es2023` lib the project compiles against; the mod runtime has it. */
    toBase64?: () => string
  }

  interface Uint8ArrayConstructor {
    /** Absent from the `es2023` lib the project compiles against; the mod runtime has it. */
    fromBase64?: (text: string) => Uint8Array
  }
}

/** The bytes padded base64 `text` holds; the runtime's own decoder is some forty times faster on a decoded picture of tens of MiB. */
export function fromBase64(text: string): Uint8Array {
  if (Uint8Array.fromBase64 !== undefined) return Uint8Array.fromBase64(text)
  const binary = atob(text)

  return Uint8Array.from(binary, char => char.charCodeAt(0))
}
