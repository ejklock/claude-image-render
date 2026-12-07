import { expect, test } from 'claude-code/testing'
import type { Engine, TestBody } from 'claude-code/testing'
import { fromBase64, gifPhoto, jpegEdge1024, jpegEdge1025, jpegGrey16384, jpegPhoto, jpegPlasma, jpegProgressive6600, jpegProgressive9000, jpegWide, pngHeaderOnly, pngSizeOf, storedPng, toBase64, webpPhoto } from './fixtures'
import type { Fixture } from './fixtures'
import { VIEWPORT, imageOutput, mountRead, ran } from './support'
import type { Mounted } from './support'

type Handlers = Parameters<TestBody>[1]
type Mount = Awaited<ReturnType<typeof mountRead>>

const MIB = 1048576
const CONFIG = '/cfg'
const SAVED_DIR = CONFIG + '/projects/p/s/tool-results'
const savedLine = (path: string) => '[Image: source: ' + path + ']'
const mcpOutput = (path: string) => 'shot\n' + savedLine(path)

const drawnPng = async (ui: Mount) => {
  const source = (await ui.find({ type: 'Image' }))?.props.source
  const png = typeof source === 'object' && source !== null && 'png' in source && typeof source.png === 'string' ? source.png : undefined

  return png === undefined ? undefined : pngSizeOf(png)
}

/** Counts every process the mod asks the host to run; the core must ask for none. */
function countRuns(on: Handlers): string[][] {
  const runs: string[][] = []
  on('process.run', (_, { argv }) => {
    runs.push([...argv])

    return ran(1)
  })

  return runs
}

const readOf = (fixture: Fixture, mime: string, path: string): Mounted => ({ input: { file_path: path }, output: imageOutput(fixture.base64, mime) })

const formats: Array<[string, Fixture, string, string]> = [
  ['JPEG', jpegPhoto, 'image/jpeg', '/repo/photo.jpg'],
  ['GIF', gifPhoto, 'image/gif', '/repo/photo.gif'],
  ['WebP', webpPhoto, 'image/webp', '/repo/photo.webp'],
]

for (const [title, fixture, mime, path] of formats) {
  test(`the core converts a Read of a ${title} into a PNG of its size and runs no process`, async ($, on) => {
    const runs = countRuns(on)
    const ui = await mountRead($, on, readOf(fixture, mime, path))
    const image = await ui.find({ type: 'Image' })

    expect(await drawnPng(ui)).toEqual({ width: fixture.width, height: fixture.height })
    expect(String(image?.props.alt)).toContain(path.split('/').pop())
    expect(runs).toEqual([])
  })
}

const resized: Array<[string, Fixture, { width: number; height: number }]> = [
  ['a 2000x1000 picture shrinks to 1024x512', jpegWide, { width: 1024, height: 512 }],
  ['a 1024x10 picture keeps its size', jpegEdge1024, { width: 1024, height: 10 }],
  ['a 1025x10 picture shrinks to 1024x10', jpegEdge1025, { width: 1024, height: 10 }],
]

for (const [title, fixture, size] of resized) {
  test('the core converts a Read of a JPEG so that ' + title, async ($, on) => {
    const ui = await mountRead($, on, readOf(fixture, 'image/jpeg', '/repo/photo.jpg'))

    expect(await drawnPng(ui)).toEqual(size)
  })
}

test('the core converts a Read of a PNG handed back as a JPEG by its own bytes', async ($, on) => {
  const ui = await mountRead($, on, { input: { file_path: '/repo/photo.jpg' }, output: imageOutput(toBase64(storedPng(300, 100)), 'image/jpeg') })

  expect(await drawnPng(ui)).toEqual({ width: 300, height: 100 })
})

test('the core converts a Read of a PNG over 2 MiB from its output bytes, shrunk', async ($, on) => {
  const runs = countRuns(on)
  const reads: string[] = []
  on('fs.read', (_, { path }) => (reads.push(path), { value: { base64: '' } }))
  const png = storedPng(1100, 650)
  expect(png.length).toBeGreaterThan(2 * MIB)
  const ui = await mountRead($, on, { input: { file_path: '/repo/full.png' }, output: imageOutput(toBase64(png)) })

  expect(await drawnPng(ui)).toEqual({ width: 1024, height: 605 })
  expect([runs, reads]).toEqual([[], []])
})

/** Mounts one more Read row, for a test that already mounted its first: the engine row hook is registered once. */
const mountMore = ($: Engine, mounted: Mounted, id: string) =>
  $.ui.mount({
    plugin: 'image-render',
    surface: 'terminal',
    component: 'ToolUse',
    props: { tool_use_id: id, tool: 'Read', isRunning: false, isErrored: false, isInterrupted: false, ...mounted },
    viewport: VIEWPORT,
  } as never)

test('the core converts a Read of two rows in one test with one compile of the module', async ($, on) => {
  let compiles = 0
  on('wasm.compile', ($, e, next) => (compiles += 1, next(e)))
  const first = await mountRead($, on, readOf(jpegPhoto, 'image/jpeg', '/repo/a.jpg'))
  const second = await mountMore($, readOf(gifPhoto, 'image/gif', '/repo/b.gif'), 'toolu_10')

  expect(await drawnPng(first)).toEqual({ width: 64, height: 32 })
  expect(await drawnPng(second)).toEqual({ width: 48, height: 24 })
  expect(compiles).toBe(1)
})

type SavedFile = { bytes: Uint8Array; size?: number }
type ReadRange = { path: string; offset?: number | undefined; length?: number | undefined }

/** Answers the config dir, the real path of each saved file and its bytes the way the host does, and records each read's range. */
function answerSaved(on: Handlers, files: Record<string, SavedFile>): ReadRange[] {
  const reads: ReadRange[] = []
  on('env.get', (_, { name }) => ({ value: name === 'CLAUDE_CONFIG_DIR' ? CONFIG : undefined }))
  on('fs.stat', (_, { path }) => {
    const file = files[path]
    if (path !== CONFIG && file === undefined) throw new Error('ENOENT: ' + path)

    return { value: { kind: 'file', size: file?.size ?? file?.bytes.length ?? 0, mtimeMs: 0, isLink: false, realPath: path } }
  })
  on('fs.read', (_, { path, offset, length }) => {
    reads.push({ path, offset, length })
    const file = files[path]
    if (file === undefined) throw new Error('ENOENT: ' + path)

    return { value: { base64: toBase64(file.bytes.subarray(offset ?? 0, offset === undefined ? undefined : offset + (length ?? file.bytes.length))) } }
  })

  return reads
}

const savedMount = (path: string): Mounted => ({ tool: 'mcp__probe__shot', input: {}, output: mcpOutput(path) })

test('the core converts a saved JPEG from its real path with no process', async ($, on) => {
  const path = SAVED_DIR + '/shot.jpg'
  const runs = countRuns(on)
  const reads = answerSaved(on, { [path]: { bytes: fromBase64(jpegPhoto.base64) } })
  const ui = await mountRead($, on, savedMount(path))

  expect(await drawnPng(ui)).toEqual({ width: 64, height: 32 })
  expect(reads.map(read => read.path)).toEqual([path])
  expect(runs).toEqual([])
})

test('the core converts a saved PNG over 2 MiB from its real path, shrunk', async ($, on) => {
  const path = SAVED_DIR + '/shot.png'
  const runs = countRuns(on)
  answerSaved(on, { [path]: { bytes: storedPng(1100, 650) } })
  const ui = await mountRead($, on, savedMount(path))

  expect(await drawnPng(ui)).toEqual({ width: 1024, height: 605 })
  expect(runs).toEqual([])
})

test('the core converts a saved file over 4 MiB reading it in pieces of at most 4 MiB', async ($, on) => {
  const path = SAVED_DIR + '/big.png'
  const bytes = storedPng(1300, 1300)
  expect(bytes.length).toBeGreaterThan(4 * MIB)
  const reads = answerSaved(on, { [path]: { bytes } })
  const ui = await mountRead($, on, savedMount(path))

  expect(await drawnPng(ui)).toEqual({ width: 1024, height: 1024 })
  expect(reads.map(read => read.offset ?? 0)).toEqual([0, 4 * MIB])
  expect(reads.every(read => (read.length ?? Infinity) <= 4 * MIB)).toBe(true)
})

test('the core converts a saved file over 64 MiB by refusing it without reading its bytes', async ($, on) => {
  const path = SAVED_DIR + '/huge.png'
  const reads = answerSaved(on, { [path]: { bytes: new Uint8Array(40), size: 64 * MIB + 1 } })
  const ui = await mountRead($, on, savedMount(path))

  expect(await ui.findAll({ type: 'Image' })).toEqual([])
  expect(await ui.findAll({})).toHaveLength(1)
  expect(reads).toEqual([])
})

test('the core converts a saved file of exactly 64 MiB by reading it', async ($, on) => {
  const path = SAVED_DIR + '/edge.jpg'
  const reads = answerSaved(on, { [path]: { bytes: fromBase64(jpegPhoto.base64), size: 64 * MIB } })
  await mountRead($, on, savedMount(path))

  expect(reads.length).toBeGreaterThan(0)
})

const engineRowOnly = async (ui: Mount) => {
  const drawn = await ui.findAll({})

  expect(drawn).toHaveLength(1)
  expect(drawn[0]).toMatchObject({ type: 'Text', text: 'engine row' })
}

/** A refusal leaves the core usable: the next valid picture still draws. */
async function refusing($: Engine, on: Handlers, refused: Mounted) {
  await engineRowOnly(await mountRead($, on, refused))

  expect(await drawnPng(await mountMore($, readOf(jpegPhoto, 'image/jpeg', '/repo/photo.jpg'), 'toolu_11'))).toEqual({ width: 64, height: 32 })
}

const noPicture = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'.repeat(4))

test('the core refuses bytes that are no picture and renders the engine row', async ($, on) => {
  await refusing($, on, { input: { file_path: '/repo/photo.jpg' }, output: imageOutput(toBase64(noPicture), 'image/jpeg') })
})

test('the core refuses a JPEG cut in half and renders the engine row', async ($, on) => {
  const bytes = fromBase64(jpegPlasma.base64)
  await refusing($, on, { input: { file_path: '/repo/photo.jpg' }, output: imageOutput(toBase64(bytes.subarray(0, bytes.length / 2)), 'image/jpeg') })
})

test('the core refuses a PNG header claiming 100000x100000 within a second and renders the engine row', async ($, on) => {
  const started = Date.now()
  const ui = await mountRead($, on, { input: { file_path: '/repo/photo.jpg' }, output: imageOutput(toBase64(pngHeaderOnly(100000, 100000)), 'image/jpeg') })

  expect(Date.now() - started).toBeLessThan(1000)
  await engineRowOnly(ui)
  expect(await drawnPng(await mountMore($, readOf(jpegPhoto, 'image/jpeg', '/repo/photo.jpg'), 'toolu_11'))).toEqual({ width: 64, height: 32 })
})

test('the core refuses a PNG over 2 MiB whose header claims 100000x100000 and renders the engine row', async ($, on) => {
  const claimed = new Uint8Array(2 * MIB + 1)
  claimed.set(pngHeaderOnly(100000, 100000))
  await refusing($, on, { input: { file_path: '/repo/full.png' }, output: imageOutput(toBase64(claimed)) })
})

test('the core refuses a picture whose converted PNG is still over 2 MiB and renders the engine row', async ($, on) => {
  await refusing($, on, { input: { file_path: '/repo/noise.png' }, output: imageOutput(toBase64(storedPng(1024, 1024, 'noise'))) })
})

test('the core refuses a module that a wasm.compile hook refuses and renders the engine row', async ($, on) => {
  let refusals = 0
  on('wasm.compile', () => (refusals += 1, { deny: 'compiling is not allowed' }))
  await engineRowOnly(await mountRead($, on, readOf(jpegPhoto, 'image/jpeg', '/repo/photo.jpg')))

  expect(refusals).toBeGreaterThan(0)
})

test('the core returns a status for a 9000x9000 progressive JPEG and renders the engine row', async ($, on) => {
  await refusing($, on, readOf(jpegProgressive9000, 'image/jpeg', '/repo/large.jpg'))
})

test('the core returns a status for a 16384x16384 grey progressive JPEG and renders the engine row', async ($, on) => {
  await refusing($, on, readOf(jpegGrey16384, 'image/jpeg', '/repo/grey.jpg'))
})

const jpegRead = (bytes: Uint8Array): Mounted => ({ input: { file_path: '/repo/photo.jpg' }, output: imageOutput(toBase64(bytes), 'image/jpeg') })

/** The progressive JPEG with the size its start-of-frame header declares replaced, so one fixture stands for any size. */
const withDeclaredSize = (jpeg: Uint8Array, width: number, height: number): Uint8Array => {
  const bytes = jpeg.slice()
  const frame = bytes.findIndex((byte, index) => byte === 0xff && bytes[index + 1] === 0xc2)
  const view = new DataView(bytes.buffer)
  view.setUint16(frame + 5, height)
  view.setUint16(frame + 7, width)

  return bytes
}

test('the core returns a status for a 6600x6600 progressive JPEG past its limit and renders the engine row', async ($, on) => {
  await refusing($, on, readOf(jpegProgressive6600, 'image/jpeg', '/repo/large.jpg'))
})

/** The core's allocation limit; a colour picture is charged 3 bytes a pixel, so its largest square side follows from it. */
const CORE_MAX_ALLOC = 94 * MIB
const LARGEST_COLOUR_SIDE = Math.floor(Math.sqrt(CORE_MAX_ALLOC / 3))

test('the core returns a status for a progressive JPEG of the largest side its limit admits by converting it', async ($, on) => {
  const bytes = withDeclaredSize(fromBase64(jpegProgressive6600.base64), LARGEST_COLOUR_SIDE, LARGEST_COLOUR_SIDE)
  const ui = await mountRead($, on, jpegRead(bytes))

  expect(await drawnPng(ui)).toEqual({ width: 1024, height: 1024 })
})

/** The JPEG's bytes followed by `length` bytes none of which is a marker, as a phone appends its own data after the end of the picture. */
const withTrailer = (jpeg: Uint8Array, length: number): Uint8Array => {
  const bytes = new Uint8Array(jpeg.length + length)
  bytes.set(jpeg)
  bytes.fill(0x41, jpeg.length)

  return bytes
}

/** The JPEG with a comment segment that holds an end-of-image marker inserted right after its start, and its own end marker cut off. */
const withEndMarkerInComment = (jpeg: Uint8Array): Uint8Array => {
  const comment = Uint8Array.of(0xff, 0xfe, 0x00, 0x06, 0xff, 0xd9, 0x41, 0x41)
  const bytes = new Uint8Array(jpeg.length - 2 + comment.length)
  bytes.set(jpeg.subarray(0, 2))
  bytes.set(comment, 2)
  bytes.set(jpeg.subarray(2, jpeg.length - 2), 2 + comment.length)

  return bytes
}

for (const [title, length] of [['2048 bytes', 2048], ['64 KiB', 64 * 1024]] as const) {
  test(`the core accepts a JPEG trailer of ${title} after the end marker and converts the picture`, async ($, on) => {
    const ui = await mountRead($, on, jpegRead(withTrailer(fromBase64(jpegWide.base64), length)))

    expect(await drawnPng(ui)).toEqual({ width: 1024, height: 512 })
  })
}

test('the core accepts a JPEG trailer only after the end marker: one cut before it renders the engine row', async ($, on) => {
  const bytes = fromBase64(jpegPhoto.base64)
  await refusing($, on, jpegRead(bytes.subarray(0, bytes.length - 2)))
})

test('the core accepts a JPEG trailer only after the end marker: an end marker inside a comment is not one', async ($, on) => {
  await refusing($, on, jpegRead(withEndMarkerInComment(fromBase64(jpegPhoto.base64))))
})

/** The bytes of `head` followed by those of `tail`. */
const joined = (head: Uint8Array, tail: Uint8Array): Uint8Array => {
  const bytes = new Uint8Array(head.length + tail.length)
  bytes.set(head)
  bytes.set(tail, head.length)

  return bytes
}

/** `length` pseudo-random bytes from `seed`, as the video that follows a motion photo's picture looks to a byte search. */
const randomBytes = (length: number, seed: number): Uint8Array => {
  const bytes = new Uint8Array(length)
  let state = seed
  for (let index = 0; index < length; index += 1) {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    bytes[index] = state & 0xff
  }

  return bytes
}

const holdsStartOfScan = (bytes: Uint8Array): boolean => bytes.some((byte, index) => byte === 0xff && bytes[index + 1] === 0xda)

test('the core accepts a JPEG trailer that holds a start-of-scan marker and converts the picture', async ($, on) => {
  const ui = await mountRead($, on, jpegRead(joined(fromBase64(jpegWide.base64), Uint8Array.of(0x41, 0xff, 0xda, 0x41))))

  expect(await drawnPng(ui)).toEqual({ width: 1024, height: 512 })
})

test('the core accepts a JPEG trailer of 1 MiB of random bytes that holds a start-of-scan marker and converts the picture', async ($, on) => {
  const trailer = randomBytes(MIB, 2)
  expect(holdsStartOfScan(trailer)).toBe(true)
  const ui = await mountRead($, on, jpegRead(joined(fromBase64(jpegWide.base64), trailer)))

  expect(await drawnPng(ui)).toEqual({ width: 1024, height: 512 })
})

test('the core accepts a JPEG trailer that is a second JPEG cut mid-scan and converts the whole primary', async ($, on) => {
  const second = fromBase64(jpegPlasma.base64)
  const ui = await mountRead($, on, jpegRead(joined(fromBase64(jpegWide.base64), second.subarray(0, second.length / 2))))

  expect(await drawnPng(ui)).toEqual({ width: 1024, height: 512 })
})

test('the core compiles again for a later row after a compile was refused', async ($, on) => {
  let compiles = 0
  on('wasm.compile', ($, e, next) => (compiles += 1, compiles === 1 ? { deny: 'compiling is not allowed once' } : next(e)))
  await engineRowOnly(await mountRead($, on, readOf(jpegPhoto, 'image/jpeg', '/repo/first.jpg')))
  const later = await mountMore($, readOf(gifPhoto, 'image/gif', '/repo/second.gif'), 'toolu_12')

  expect(await drawnPng(later)).toEqual({ width: 48, height: 24 })
  expect(compiles).toBe(2)
})
