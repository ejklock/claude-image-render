import type { Hook } from 'claude-code'

import { isOversizeRead, readPng } from './png'
import type { Png } from './png'
import { fromBase64 } from './raster'
import type { Raster } from './raster'

type FullHost = Parameters<Hook<'ui.render'>>[0]

/** The host calls the conversion makes, so a caller can hand over only these. */
export type ConvertHost = {
  env: Pick<FullHost['env'], 'get'>
  fs: Pick<FullHost['fs'], 'read' | 'write'>
  process: Pick<FullHost['process'], 'run'>
  session: Pick<FullHost['session'], 'id'>
}

const MIME_FORMATS: Readonly<Record<string, string>> = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif', 'image/webp': 'webp' }
// Bounds the picture to what the terminal draws, and the PNG under the size `readPng` accepts.
const LONGEST_SIDE = 1024
// Bounds the zoom pane's decoded copy: about 64 MiB of pixels at most.
const RASTER_LONGEST_SIDE = 4096
// The most bytes one host read returns.
const READ_CHUNK = 4194304
const CONVERT_TIMEOUT_MS = 5000
const SCRATCH_FOLDER = 'image-render'
// A WebP names itself at bytes 8 to 12, after its RIFF size.
const SIGNATURE_LENGTH = 12
const SIGNATURES: ReadonlyArray<readonly [string, string]> = [
  ['png', '\x89PNG\r\n\x1a\n'],
  ['jpeg', '\xff\xd8\xff'],
  ['gif', 'GIF8'],
]

// Keeps overlapping reads in this process from removing each other's files; the session id in the name does the same across sessions sharing a TMPDIR.
let scratchCount = 0

/** A JPEG, GIF or WebP, or a PNG over the size limit, that a finished Read returned, converted to a PNG the Image element draws; nothing when it cannot be converted. */
export async function convertedPng(host: ConvertHost, output: unknown, input: unknown): Promise<Png | undefined> {
  const format = readFormat(output)
  const path = readPath(input)
  if (format === undefined || path === undefined) return undefined
  if (format === 'png' && !isOversizeRead(output)) return undefined

  return convertFile(host, path)
}

/** The file at `path`, a PNG, JPEG, GIF or WebP, converted to a PNG the Image element draws; nothing when it cannot be converted. */
export async function convertFile(host: ConvertHost, path: string): Promise<Png | undefined> {
  return throughScratch(
    host,
    scratch => convert(host, path, scratch),
    async scratch => readPng((await host.fs.read(scratch, { as: 'bytes' })).base64, path.split('/').pop() || 'image.png'),
  )
}

/**
 * The file at `path` decoded once to RGBA pixels, no longer than `RASTER_LONGEST_SIDE`, so the zoom pane crops it in memory at every key.
 * Nothing without magick, a known format or a size magick reports.
 */
export async function decodeRaster(host: ConvertHost, path: string): Promise<Raster | undefined> {
  let size: { width: number; height: number } | undefined
  const decoded = await throughScratch(
    host,
    async scratch => {
      const coder = hasGlob(path) ? undefined : await fileCoder(host, path)
      if (coder === undefined) return false
      const resize = `${RASTER_LONGEST_SIDE}x${RASTER_LONGEST_SIDE}>`
      const argv = ['/usr/bin/env', 'magick', `${coder}:${path}[0]`, '-resize', resize, '-depth', '8', '-print', '%w %h', `rgba:${scratch}`]
      const ran = await host.process.run(argv, { timeoutMs: CONVERT_TIMEOUT_MS }).catch(() => undefined)
      size = ran?.exitCode === 0 ? printedSize(ran.stdout) : undefined

      return size !== undefined
    },
    scratch => (size === undefined ? Promise.resolve(undefined) : readRaster(host, scratch, size)),
  )

  return decoded
}

function printedSize(stdout: string): { width: number; height: number } | undefined {
  const [width = 0, height = 0] = stdout.trim().split(' ').map(Number)

  return width > 0 && height > 0 ? { width, height } : undefined
}

/** The raw pixels at `path`, read in pieces the host's read limit allows; nothing when the file holds fewer bytes than the size says. */
async function readRaster(host: ConvertHost, path: string, size: { width: number; height: number }): Promise<Raster | undefined> {
  const pixels = new Uint8Array(size.width * size.height * 4)
  let offset = 0
  while (offset < pixels.length) {
    const length = Math.min(READ_CHUNK, pixels.length - offset)
    const piece = fromBase64((await host.fs.read(path, { as: 'bytes', offset, length })).base64)
    if (piece.length === 0) return undefined
    pixels.set(piece.subarray(0, pixels.length - offset), offset)
    offset += piece.length
  }

  return { pixels, ...size }
}

/** Runs `write` against a fresh scratch file and reads back what it left there; the scratch is removed whatever happens. */
async function throughScratch<T>(host: ConvertHost, write: (scratch: string) => Promise<boolean>, read: (scratch: string) => Promise<T | undefined>): Promise<T | undefined> {
  let scratch: string | undefined
  try {
    scratch = await scratchPath(host)
    // Writing the empty file makes its folder, which the converters do not.
    await host.fs.write(scratch, '')
    if (!(await write(scratch))) return undefined

    return await read(scratch)
  } catch {
    return undefined
  } finally {
    if (scratch !== undefined) await host.process.run(['rm', '-f', scratch]).catch(() => undefined)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readFormat(output: unknown): string | undefined {
  if (!isRecord(output) || output.type !== 'image' || !isRecord(output.file)) return undefined
  const { type } = output.file

  return typeof type === 'string' ? MIME_FORMATS[type] : undefined
}

function readPath(input: unknown): string | undefined {
  if (!isRecord(input)) return undefined

  return typeof input.file_path === 'string' && input.file_path.startsWith('/') ? input.file_path : undefined
}

/** sips prints a warning and exits zero for a file it cannot read, so only its output tells; it has no shrink-only flag, hence the size query. */
async function readSize(host: ConvertHost, path: string): Promise<{ width: number; height: number } | undefined> {
  const ran = await host.process.run(['/usr/bin/sips', '-g', 'pixelWidth', '-g', 'pixelHeight', path], { timeoutMs: CONVERT_TIMEOUT_MS }).catch(() => undefined)
  if (ran === undefined || ran.exitCode !== 0) return undefined
  const width = Number(/^\s*pixelWidth: (\d+)\s*$/m.exec(ran.stdout)?.[1])
  const height = Number(/^\s*pixelHeight: (\d+)\s*$/m.exec(ran.stdout)?.[1])

  return width > 0 && height > 0 ? { width, height } : undefined
}

function sipsArgv(path: string, scratch: string, size: { width: number; height: number } | undefined): string[] | undefined {
  if (size === undefined) return undefined
  const shrink = Math.max(size.width, size.height) > LONGEST_SIDE ? ['-Z', String(LONGEST_SIDE)] : []

  return ['/usr/bin/sips', '-s', 'format', 'png', ...shrink, path, '--out', scratch]
}

function magickArgv(coder: string, path: string, scratch: string): string[] {
  return ['/usr/bin/env', 'magick', `${coder}:${path}[0]`, '-resize', `${LONGEST_SIDE}x${LONGEST_SIDE}>`, `png:${scratch}`]
}

async function scratchPath(host: ConvertHost): Promise<string> {
  const tmp = ((await host.env.get('TMPDIR')) ?? '/tmp').replace(/\/$/, '')
  const session = (await host.session.id()).replace(/[^A-Za-z0-9-]/g, '-')
  scratchCount += 1

  return `${tmp}/${SCRATCH_FOLDER}/${session}-${scratchCount}.png`
}

/**
 * True when sips or, failing that, magick exits zero; one that cannot start or times out counts as failed.
 * Tried in order: sips ships with macOS, magick is the portable fallback.
 */
async function convert(host: ConvertHost, path: string, scratch: string): Promise<boolean> {
  const sips = sipsArgv(path, scratch, await readSize(host, path))
  if (sips !== undefined && (await runs(host, sips))) return true
  if (hasGlob(path)) return false
  const coder = await fileCoder(host, path)

  return coder !== undefined && (await runs(host, magickArgv(coder, path, scratch)))
}

/**
 * The magick coder of the file's real format, from its leading bytes: Claude Code hands a shrunk PNG back as `image/jpeg`, so the MIME type cannot pick it.
 * A pinned coder keeps magick from choosing one by content, such as SVG or MSL.
 */
async function fileCoder(host: ConvertHost, path: string): Promise<string | undefined> {
  let header: string
  try {
    header = atob((await host.fs.read(path, { as: 'bytes', length: SIGNATURE_LENGTH })).base64)
  } catch {
    return undefined
  }
  if (header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP') return 'webp'

  return SIGNATURES.find(([, signature]) => header.startsWith(signature))?.[0]
}

// ImageMagick reads `*`, `?` and `[` in a name as a glob or a frame, so it never gets such a path.
function hasGlob(path: string): boolean {
  return /[*?[]/.test(path)
}

async function runs(host: ConvertHost, argv: string[]): Promise<boolean> {
  return host.process.run(argv, { timeoutMs: CONVERT_TIMEOUT_MS }).then(
    ran => ran.exitCode === 0,
    () => false,
  )
}
