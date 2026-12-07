import type { Hook } from 'claude-code'

type FullHost = Parameters<Hook<'ui.render'>>[0]

/** The host call the core's compile makes, so a caller can hand over only this. */
export type CoreHost = { wasm: Pick<FullHost['wasm'], 'compile'> }

/** A picture the core decoded, shrunk and encoded: the PNG's bytes and the size it draws. */
export type CorePng = { bytes: Uint8Array; width: number; height: number }

/** The calls the core module exports, over the linear memory they all share. */
type CoreExports = {
  memory: WebAssembly.Memory
  buffer: (length: number) => number
  release: (pointer: number, length: number) => void
  png: (pointer: number, length: number, longest: number) => number
  out_ptr: () => number
  out_len: () => number
  width: () => number
  height: () => number
}

declare global {
  interface Uint8Array {
    /** Absent from the `es2023` lib the project compiles against; the mod runtime has it. */
    toBase64?: () => string
  }
}

const BINARY_CHUNK = 32768
const CALLS = ['buffer', 'release', 'png', 'out_ptr', 'out_len', 'width', 'height'] as const

// Compiling costs milliseconds, so the module is compiled once per process; a refused compile is forgotten so a later call asks again.
let compiled: Promise<WebAssembly.Module> | undefined

/** The module's exports as the calls it should offer; the check is the only guard, since an export's signature is not part of its type. */
function coreOf(exports: Record<string, unknown>): CoreExports {
  if (!(exports.memory instanceof WebAssembly.Memory) || !CALLS.every(name => typeof exports[name] === 'function')) {
    throw new Error('the image core lacks an export')
  }

  return exports as unknown as CoreExports
}

function compiledCore(host: CoreHost): Promise<WebAssembly.Module> {
  if (compiled === undefined) {
    const compiling = host.wasm.compile('./core.wasm')
    compiled = compiling
    compiling.catch(() => {
      if (compiled === compiling) compiled = undefined
    })
  }

  return compiled
}

/** A fresh instance of the core, so one picture's memory never outlives its call. */
async function instantiate(host: CoreHost): Promise<CoreExports> {
  const { exports } = await WebAssembly.instantiate(await compiledCore(host), {})

  return coreOf(exports)
}

/**
 * The picture in `bytes`, a PNG, JPEG, GIF or WebP, decoded, shrunk to `longest` pixels on its longest side and encoded as PNG.
 * Nothing when the bytes are no picture, end early or declare a size past the core's limits, and when the core cannot run.
 *
 * @param {CoreHost} host - The host that compiles the core.
 * @param {Uint8Array} bytes - The picture's file.
 * @param {number} longest - The longest side the result may have, in pixels.
 * @returns {Promise<CorePng | undefined>} The PNG, or nothing when it cannot be made.
 */
export async function convertWithCore(host: CoreHost, bytes: Uint8Array, longest: number): Promise<CorePng | undefined> {
  try {
    const core = await instantiate(host)
    const input = core.buffer(bytes.length)
    try {
      new Uint8Array(core.memory.buffer, input, bytes.length).set(bytes)
      if (core.png(input, bytes.length, longest) !== 0) return undefined
      const output = core.out_ptr()
      const length = core.out_len()
      try {
        return { bytes: new Uint8Array(core.memory.buffer, output, length).slice(), width: core.width(), height: core.height() }
      } finally {
        core.release(output, length)
      }
    } finally {
      core.release(input, bytes.length)
    }
  } catch {
    return undefined
  }
}

/** The bytes as padded base64, built in slices so a large picture never overflows the call stack. */
export function toBase64(bytes: Uint8Array): string {
  if (bytes.toBase64 !== undefined) return bytes.toBase64()
  let binary = ''
  for (let start = 0; start < bytes.length; start += BINARY_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(start, start + BINARY_CHUNK))
  }

  return btoa(binary)
}
