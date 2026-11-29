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

/** The `crop` of `raster`, sampled every few pixels when it holds more than an `{ rgba }` source takes. */
export function cropRaster(raster: Raster, crop: Crop): RgbaPicture {
  const stride = Math.max(1, Math.ceil(Math.sqrt((crop.width * crop.height) / MAX_PIXELS)), Math.ceil(Math.max(crop.width, crop.height) / MAX_SIDE))
  const width = Math.max(1, Math.floor(crop.width / stride))
  const height = Math.max(1, Math.floor(crop.height / stride))
  const out = new Uint8Array(width * height * 4)
  for (let row = 0; row < height; row += 1) {
    const sourceRow = (crop.top + row * stride) * raster.width
    for (let column = 0; column < width; column += 1) {
      const from = (sourceRow + crop.left + column * stride) * 4
      out.set(raster.pixels.subarray(from, from + 4), (row * width + column) * 4)
    }
  }

  return { rgba: toBase64(out), width, height }
}

/** The bytes as padded base64, built in slices so a large picture never overflows the call stack. */
function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let start = 0; start < bytes.length; start += BINARY_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(start, start + BINARY_CHUNK))
  }

  return btoa(binary)
}

declare global {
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
