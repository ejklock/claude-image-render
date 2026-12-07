import { expect, test } from 'claude-code/testing'
import type { Engine, TestBody } from 'claude-code/testing'
import { parsePng, readPng } from '../hooks/png'
import { gifPhoto, jpegPhoto, pngSizeOf, storedPng, toBase64, webpPhoto } from './fixtures'
import type { Fixture } from './fixtures'
import { VIEWPORT, pngBytes, base64Of, pngBase64, mountRead, imageOutput, ran, answerHost } from './support'
import type { Mounted, HostAnswers } from './support'

test('a finished Read mounted on the terminal renders what the engine draws', async ($, on) => {
  on('ui.render', { component: 'ToolUse' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text key="engine-row">engine row</Text>
  })
  const ui = await $.ui.mount({
    plugin: 'image-render',
    surface: 'terminal',
    component: 'ToolUse',
    props: {
      tool_use_id: 'toolu_1',
      tool: 'Read',
      input: { file_path: '/repo/notes.txt' },
      isRunning: false,
      isErrored: false,
      isInterrupted: false,
      output: { type: 'text', file: { filePath: '/repo/notes.txt', content: 'hello', numLines: 1, startLine: 1, totalLines: 1 } },
    },
    viewport: VIEWPORT,
  })

  expect(await ui.find({ text: 'engine row' })).toBeDefined()
  const drawn = await ui.findAll({})
  expect(drawn).toHaveLength(1)
  expect(drawn[0]).toMatchObject({ type: 'Text', text: 'engine row' })
})

test('a finished Bash mounted on the terminal renders what the engine draws', async ($, on) => {
  on('ui.render', { component: 'ToolUse' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text key="engine-row">engine row</Text>
  })
  const ui = await $.ui.mount({
    plugin: 'image-render',
    surface: 'terminal',
    component: 'ToolUse',
    props: {
      tool_use_id: 'toolu_2',
      tool: 'Bash',
      input: { command: 'echo hello' },
      isRunning: false,
      isErrored: false,
      isInterrupted: false,
      output: { stdout: 'hello', stderr: '', interrupted: false },
    },
    viewport: VIEWPORT,
  })

  expect(await ui.find({ text: 'engine row' })).toBeDefined()
  const drawn = await ui.findAll({})
  expect(drawn).toHaveLength(1)
  expect(drawn[0]).toMatchObject({ type: 'Text', text: 'engine row' })
})


const sizes: Array<[string, number, number, number, number]> = [
  ['a wide picture is drawn 60 columns wide', 1600, 400, 60, 8],
  ['a tall picture shrinks to the row cap', 400, 1600, 16, 32],
  ['a picture exactly at the row cap keeps the full width', 600, 640, 60, 32],
  ['a picture just above the row cap narrows', 600, 650, 59, 32],
  ['a picture keeps its aspect at 60 columns', 1130, 640, 60, 17],
]

for (const [title, width, height, columns, rows] of sizes) {
  test('a PNG Read draws the picture under the engine row: ' + title, async ($, on) => {
    const base64 = pngBase64(width, height)
    const ui = await mountRead($, on, { output: imageOutput(base64) })
    const drawn = (await ui.findAll({})).filter(node => node.type === 'Text' || node.type === 'Image')

    expect(drawn.map(node => node.type)).toEqual(['Text', 'Image'])
    expect(drawn[0]).toMatchObject({ text: 'engine row' })
    expect(drawn[1]?.props).toMatchObject({ source: { png: base64 }, columns, rows })
    expect(String(drawn[1]?.props.alt)).toContain('shot.png')
  })
}

test('a PNG Read with no viewport draws the picture 60 columns wide', async ($, on) => {
  const ui = await mountRead($, on, { output: imageOutput(pngBase64(100, 40)), viewport: undefined })
  const image = await ui.find({ type: 'Image' })

  expect(image?.props).toMatchObject({ columns: 60, rows: 12 })
})

const narrow: Array<[string, number, number, number]> = [
  ['a viewport leaving exactly 60 columns', 67, 60, 8],
  ['a viewport leaving 59 columns', 66, 59, 7],
  ['a 50-column viewport', 50, 43, 5],
]

for (const [title, viewportColumns, columns, rows] of narrow) {
  test('a PNG Read narrows the picture to the room the terminal leaves: ' + title, async ($, on) => {
    const ui = await mountRead($, on, { output: imageOutput(pngBase64(1600, 400)), viewport: { columns: viewportColumns, rows: 40 } })
    const image = await ui.find({ type: 'Image' })

    expect(image?.props).toMatchObject({ columns, rows })
  })
}

const engineRowOnly: Array<[string, Mounted]> = [
  ['a JPEG Read', { output: imageOutput(pngBase64(10, 10), 'image/jpeg') }],
  ['a running PNG Read', { state: { isRunning: true }, output: imageOutput(pngBase64(10, 10)) }],
  ['an errored PNG Read', { state: { isErrored: true }, output: imageOutput(pngBase64(10, 10)) }],
  ['an interrupted PNG Read', { state: { isInterrupted: true }, output: imageOutput(pngBase64(10, 10)) }],
  ['a Bash ToolUse', { tool: 'Bash', output: imageOutput(pngBase64(10, 10)) }],
  ['a PNG Read off the terminal', { surface: 'desktop', output: imageOutput(pngBase64(10, 10)) }],
  ['a PNG over 2 MiB decoded', { output: imageOutput(pngBase64(10, 10, 2097153)) }],
  ['an output with no file', { output: { type: 'image' } }],
  ['a non-string base64', { output: { type: 'image', file: { base64: 7, type: 'image/png', originalSize: 1 } } }],
  ['bytes without the PNG signature', { output: imageOutput(base64Of(new Uint8Array(33))) }],
  ['a truncated header', { output: imageOutput(base64Of(pngBytes(10, 10).slice(0, 20))) }],
  ['a zero width', { output: imageOutput(pngBase64(0, 10)) }],
  ['a zero height', { output: imageOutput(pngBase64(10, 0)) }],
]

for (const [title, mounted] of engineRowOnly) {
  test(title + ' renders the engine row alone', async ($, on) => {
    const ui = await mountRead($, on, mounted)
    const drawn = await ui.findAll({})

    expect(drawn).toHaveLength(1)
    expect(drawn[0]).toMatchObject({ type: 'Text', text: 'engine row' })
  })
}

test('a PNG of exactly 2 MiB decoded is drawn', async ($, on) => {
  const ui = await mountRead($, on, { output: imageOutput(pngBase64(10, 10, 2097152)) })

  expect(await ui.findAll({ type: 'Image' })).toHaveLength(1)
})

const readInput = { file_path: '/repo/shot.png' }

test('parsePng returns the PNG a Read produced with its size and file name', () => {
  const base64 = pngBase64(1600, 400)

  expect(parsePng(imageOutput(base64), readInput)).toEqual({ base64, width: 1600, height: 400, name: 'shot.png' })
})

test('parsePng reads width and height as unsigned', () => {
  expect(parsePng(imageOutput(pngBase64(0xffffffff, 0xffffffff)), readInput)).toMatchObject({ width: 4294967295, height: 4294967295 })
})

test('parsePng names a PNG image.png when the input has no file path', () => {
  expect(parsePng(imageOutput(pngBase64(10, 10)), {})?.name).toBe('image.png')
})

test('parsePng returns a PNG of exactly 2 MiB decoded', () => {
  expect(parsePng(imageOutput(pngBase64(10, 10, 2097152)), readInput)).toBeDefined()
})

const rejected: Array<[string, unknown]> = [
  ['a non-object output', 'not an object'],
  ['a null output', null],
  ['an output whose type is not image', { ...imageOutput(pngBase64(10, 10)), type: 'text' }],
  ['an output with no file', { type: 'image' }],
  ['a JPEG', imageOutput(pngBase64(10, 10), 'image/jpeg')],
  ['a non-string base64', { type: 'image', file: { base64: 7, type: 'image/png', originalSize: 1 } }],
  ['2 MiB plus one byte decoded', imageOutput(pngBase64(10, 10, 2097153))],
  ['33 zero bytes with no signature', imageOutput(base64Of(new Uint8Array(33)))],
  [
    'a signature with one byte changed',
    imageOutput(base64Of(Uint8Array.from(pngBytes(10, 10), (byte, index) => (index === 7 ? byte ^ 1 : byte)))),
  ],
  ['a header of 20 bytes', imageOutput(base64Of(pngBytes(10, 10).slice(0, 20)))],
  ['a header of 23 bytes with a non-zero height', imageOutput(base64Of(pngBytes(10, 0x01020304).slice(0, 23)))],
  ['a width of zero', imageOutput(pngBase64(0, 10))],
  ['a height of zero', imageOutput(pngBase64(10, 0))],
  ['base64 invalid in its first 32 characters', imageOutput('!'.repeat(32) + pngBase64(10, 10).slice(32))],
  ['an empty base64', imageOutput('')],
]

for (const [title, output] of rejected) {
  test('parsePng returns nothing for ' + title, () => {
    expect(parsePng(output, readInput)?.name).toBeUndefined()
  })
}

const jpegRead = (file_path = '/repo/photo.jpg') => ({ input: { file_path }, output: imageOutput(base64Of(new Uint8Array(40)), 'image/jpeg') })
const photoRead = (fixture: Fixture, mime: string, file_path: string): Mounted => ({ input: { file_path }, output: imageOutput(fixture.base64, mime) })

const converted: Array<[string, Fixture, string, string, number]> = [
  ['JPEG', jpegPhoto, 'image/jpeg', '/repo/photo.jpg', 15],
  ['GIF', gifPhoto, 'image/gif', '/repo/photo.gif', 15],
  ['WebP', webpPhoto, 'image/webp', '/repo/photo.webp', 8],
]

for (const [title, fixture, mime, path, rows] of converted) {
  test(`a ${title} Read draws the converted PNG under the engine row, sized like a PNG Read`, async ($, on) => {
    const runs = answerHost(on)
    const ui = await mountRead($, on, photoRead(fixture, mime, path))
    const drawn = (await ui.findAll({})).filter(node => node.type === 'Text' || node.type === 'Image')

    expect(drawn.map(node => node.type)).toEqual(['Text', 'Image'])
    expect(drawn[0]).toMatchObject({ text: 'engine row' })
    expect(await imageSizes(ui)).toEqual([{ width: fixture.width, height: fixture.height }])
    expect(drawn[1]?.props).toMatchObject({ columns: 60, rows })
    expect(String(drawn[1]?.props.alt)).toContain(path.split('/').pop())
    expect([runs, runs.reads, runs.writes]).toEqual([[], [], []])
  })
}

const awkwardPaths = ['/my repo/a photo.jpg', '/repo/a*b.jpg', '/repo/a?b.jpg', '/repo/a[1]b.jpg']

for (const path of awkwardPaths) {
  test('a JPEG Read of ' + path + ' is converted from its bytes', async ($, on) => {
    const runs = answerHost(on)
    const ui = await mountRead($, on, photoRead(jpegPhoto, 'image/jpeg', path))

    expect(await imageSizes(ui)).toEqual([{ width: 64, height: 32 }])
    expect(runs).toEqual([])
  })
}

const undecodable: Array<[string, Mounted]> = [
  ['its bytes are no picture', jpegRead()],
  ['its output holds no bytes', { input: { file_path: '/repo/photo.jpg' }, output: { type: 'image', file: { type: 'image/jpeg' } } }],
  ['its bytes are empty', { input: { file_path: '/repo/photo.jpg' }, output: imageOutput('', 'image/jpeg') }],
]

for (const [title, mounted] of undecodable) {
  test('a JPEG Read renders the engine row alone when ' + title, async ($, on) => {
    answerHost(on)
    const ui = await mountRead($, on, mounted)
    const drawn = await ui.findAll({})

    expect(drawn).toHaveLength(1)
    expect(drawn[0]).toMatchObject({ type: 'Text', text: 'engine row' })
  })
}

const noConversion: Array<[string, Mounted, number]> = [
  ['a relative file path', jpegRead('photo.jpg'), 0],
  ['no file path', { input: {}, output: jpegRead().output }, 0],
  ['a non-string file path', { input: { file_path: 7 }, output: jpegRead().output }, 0],
  ['a BMP', { ...jpegRead(), output: imageOutput(base64Of(new Uint8Array(40)), 'image/bmp') }, 0],
  ['a running JPEG Read', { ...jpegRead(), state: { isRunning: true } }, 0],
  ['an errored JPEG Read', { ...jpegRead(), state: { isErrored: true } }, 0],
  ['an interrupted JPEG Read', { ...jpegRead(), state: { isInterrupted: true } }, 0],
  ['a JPEG Read off the terminal', { ...jpegRead(), surface: 'desktop' }, 0],
  ['a JPEG output of a Bash ToolUse', { ...jpegRead(), tool: 'Bash' }, 0],
  ['a PNG Read', { output: imageOutput(pngBase64(10, 10)) }, 1],
]

for (const [title, mounted, images] of noConversion) {
  test(title + ' runs no process', async ($, on) => {
    const runs = answerHost(on)
    const ui = await mountRead($, on, mounted)

    expect(runs).toEqual([])
    expect(runs.writes).toEqual([])
    expect(await ui.findAll({ type: 'Image' })).toHaveLength(images)
  })
}

const readPngCases: Array<[string, string, boolean]> = [
  ['a valid 1600x400 PNG', pngBase64(1600, 400), true],
  ['a PNG of exactly 2 MiB decoded', pngBase64(10, 10, 2097152), true],
  ['2 MiB plus one byte decoded', pngBase64(10, 10, 2097153), false],
  ['33 zero bytes with no signature', base64Of(new Uint8Array(33)), false],
  ['a signature with one byte changed', base64Of(Uint8Array.from(pngBytes(10, 10), (byte, index) => (index === 7 ? byte ^ 1 : byte))), false],
  ['a header of 23 bytes with a non-zero height', base64Of(pngBytes(10, 0x01020304).slice(0, 23)), false],
  ['a width of zero', pngBase64(0, 10), false],
  ['a height of zero', pngBase64(10, 0), false],
  ['base64 invalid in its first 32 characters', '!'.repeat(32) + pngBase64(10, 10).slice(32), false],
  ['an empty string', '', false],
]

for (const [title, base64, accepted] of readPngCases) {
  test('readPng ' + (accepted ? 'accepts ' : 'refuses ') + title, () => {
    expect(readPng(base64, 'x.png') !== undefined).toBe(accepted)
  })
}

test('readPng reads width and height as unsigned and carries the name', () => {
  expect(readPng(pngBase64(0xffffffff, 0xffffffff), 'big.png')).toEqual({
    base64: pngBase64(0xffffffff, 0xffffffff),
    width: 4294967295,
    height: 4294967295,
    name: 'big.png',
  })
})
test('a Read converts its bytes with no environment, session, file or process call', async ($, on) => {
  const calls: string[] = []
  on('env.get', () => (calls.push('env.get'), { value: undefined }))
  on('session.id', () => (calls.push('session.id'), { value: 'sess' }))
  on('process.run', () => (calls.push('process.run'), ran(0)))
  on('fs.read', () => (calls.push('fs.read'), { value: '' }))
  on('fs.write', () => (calls.push('fs.write'), { value: undefined }))
  on('fs.stat', () => (calls.push('fs.stat'), { value: {} as never }))
  const ui = await mountRead($, on, photoRead(jpegPhoto, 'image/jpeg', '/repo/photo.jpg'))

  expect(await ui.findAll({ type: 'Image' })).toHaveLength(1)
  expect(calls).toEqual([])
})

test('a JPEG Read draws the engine row and no Image element when a plugin removes Image from the resolved table', async ($, on) => {
  on('ui.resolve', async ($, e, next) => {
    const { Image: _image, ...table } = (await next(e)) as unknown as Record<string, unknown>

    return table as never
  })
  const ui = await mountRead($, on, photoRead(jpegPhoto, 'image/jpeg', '/repo/photo.jpg'))

  expect(await ui.find({ text: 'engine row' })).toBeDefined()
  expect(await ui.findAll({ type: 'Image' })).toEqual([])
})


const MCP_TOOL = 'mcp__probe__shot'
const textBlock = (text: string) => ({ type: 'text', text })
const imageBlock = (data: unknown, mediaType: unknown = 'image/png', sourceType: unknown = 'base64') => ({
  type: 'image',
  source: { type: sourceType, media_type: mediaType, data },
})
const mcpMounted = (output: unknown, more: Partial<Mounted> = {}): Mounted => ({ tool: MCP_TOOL, input: {}, output, ...more })
const drawnNodes = async (ui: Awaited<ReturnType<typeof mountRead>>) =>
  (await ui.findAll({})).filter(node => node.type === 'Text' || node.type === 'Image')

test('an MCP tool call returning one PNG block draws the picture under the engine row fitted as a Read of the same size', async ($, on) => {
  const base64 = pngBase64(1600, 400)
  const probe = [textBlock('shot'), imageBlock(base64), textBlock('[Image: source: /cfg/projects/p/s/tool-results/probe-blob-1.png]')]
  const ui = await mountRead($, on, mcpMounted(probe))
  const drawn = await drawnNodes(ui)

  expect(drawn.map(node => node.type)).toEqual(['Text', 'Image'])
  expect(drawn[0]).toMatchObject({ text: 'engine row' })
  expect(drawn[1]?.props).toMatchObject({ source: { png: base64 }, columns: 60, rows: 8 })
  expect(String(drawn[1]?.props.alt)).toContain(MCP_TOOL)
})

test('an MCP tool call returning two PNG blocks draws two pictures in output order, each fitted from its own size', async ($, on) => {
  const first = pngBase64(1600, 400)
  const second = pngBase64(400, 1600)
  const ui = await mountRead($, on, mcpMounted([imageBlock(first), textBlock('between'), imageBlock(second)]))
  const images = await ui.findAll({ type: 'Image' })

  expect(images.map(node => node.props.source)).toEqual([{ png: first }, { png: second }])
  expect(images[0]?.props).toMatchObject({ columns: 60, rows: 8 })
  expect(images[1]?.props).toMatchObject({ columns: 16, rows: 32 })
  expect(images[0]?.props.alt).not.toEqual(images[1]?.props.alt)
})

test('an MCP image block after several text blocks is drawn', async ($, on) => {
  const ui = await mountRead($, on, mcpMounted([textBlock('a'), textBlock('b'), textBlock('c'), imageBlock(pngBase64(10, 10))]))

  expect(await ui.findAll({ type: 'Image' })).toHaveLength(1)
})

const undrawn: Array<[string, unknown]> = [
  ['a text-only array', [textBlock('hello'), textBlock('[Image: source: /x/tool-results/a.png]')]],
  ['an empty array', []],
  ['a string output', 'shot\n[Image: source: /x/tool-results/a.png]'],
  ['an object output with content', { content: [imageBlock(pngBase64(10, 10))] }],
  ['a null output', null],
  ['a JPEG media type', [imageBlock(pngBase64(10, 10), 'image/jpeg')]],
  ['a null media type', [imageBlock(pngBase64(10, 10), null)]],
  ['a url source', [imageBlock(pngBase64(10, 10), 'image/png', 'url')]],
  ['a non-string data', [imageBlock(7)]],
  ['an empty data', [imageBlock('')]],
  ['data that is not base64', [imageBlock('!'.repeat(40))]],
  ['data without the PNG signature', [imageBlock(base64Of(new Uint8Array(33)))]],
  ['data over 2 MiB decoded', [imageBlock(pngBase64(10, 10, 2097153))]],
  ['an image block with no source', [{ type: 'image' }]],
  ['a null block', [null]],
  ['a string block', ['image']],
  ['a number block', [3]],
]

for (const [title, output] of undrawn) {
  test('an MCP tool call with ' + title + ' renders the engine row alone', async ($, on) => {
    const ui = await mountRead($, on, mcpMounted(output))
    const drawn = await ui.findAll({})

    expect(drawn).toHaveLength(1)
    expect(drawn[0]).toMatchObject({ type: 'Text', text: 'engine row' })
  })
}

test('an MCP array mixing drawable and undrawable blocks draws only the drawable ones', async ($, on) => {
  const good = pngBase64(1600, 400)
  const output = [null, imageBlock(good), 'x', imageBlock(pngBase64(10, 10), 'image/jpeg'), imageBlock(''), imageBlock(good)]
  const ui = await mountRead($, on, mcpMounted(output))
  const images = await ui.findAll({ type: 'Image' })

  expect(images.map(node => node.props.source)).toEqual([{ png: good }, { png: good }])
})

test('a Bash tool call with the MCP probe output draws nothing added', async ($, on) => {
  const ui = await mountRead($, on, { tool: 'Bash', input: {}, output: [imageBlock(pngBase64(10, 10))] })

  expect(await ui.findAll({ type: 'Image' })).toEqual([])
  expect(await ui.findAll({})).toHaveLength(1)
})

const mcpEngineRowOnly: Array<[string, Partial<Mounted>]> = [
  ['a running', { state: { isRunning: true } }],
  ['an errored', { state: { isErrored: true } }],
  ['an interrupted', { state: { isInterrupted: true } }],
  ['a desktop', { surface: 'desktop' }],
]

for (const [title, more] of mcpEngineRowOnly) {
  test(title + ' MCP tool call with a PNG block renders the engine row alone', async ($, on) => {
    const ui = await mountRead($, on, mcpMounted([imageBlock(pngBase64(10, 10))], more))
    const drawn = await ui.findAll({})

    expect(drawn).toHaveLength(1)
    expect(drawn[0]).toMatchObject({ type: 'Text', text: 'engine row' })
  })
}

test('an MCP picture narrows to the room a narrow terminal leaves', async ($, on) => {
  const ui = await mountRead($, on, mcpMounted([imageBlock(pngBase64(1600, 400))], { viewport: { columns: 50, rows: 40 } }))
  const image = await ui.find({ type: 'Image' })

  expect(image?.props).toMatchObject({ columns: 43, rows: 5 })
})

test('an MCP tool call draws its pictures without any host call', async ($, on) => {
  const calls: string[] = []
  on('env.get', () => (calls.push('env.get'), { value: undefined }))
  on('session.id', () => (calls.push('session.id'), { value: 'sess' }))
  on('process.run', () => (calls.push('process.run'), ran(0)))
  on('fs.read', () => (calls.push('fs.read'), { value: '' }))
  on('fs.write', () => (calls.push('fs.write'), { value: undefined }))
  on('fs.stat', () => (calls.push('fs.stat'), { value: {} as never }))
  const ui = await mountRead($, on, mcpMounted([imageBlock(pngBase64(1600, 400)), imageBlock(pngBase64(10, 10), 'image/jpeg')]))

  expect(await ui.findAll({ type: 'Image' })).toHaveLength(1)
  expect(calls).toEqual([])
})
const CONFIG = '/cfg'
const SAVED_DIR = '/cfg/projects/p/s/tool-results'
const SAVED = SAVED_DIR + '/probe-blob-1.png'
const savedLine = (path: string) => '[Image: source: ' + path + ']'
const savedHost = (on: Parameters<TestBody>[1], answers: HostAnswers = {}) =>
  answerHost(on, { vars: { CLAUDE_CONFIG_DIR: CONFIG }, stat: { [CONFIG]: CONFIG, [SAVED]: SAVED }, files: { [SAVED]: pngBase64(300, 100) }, ...answers })
const imageSources = async (ui: Awaited<ReturnType<typeof mountRead>>) => (await ui.findAll({ type: 'Image' })).map(node => node.props.source)

test('a direct MCP image block drawn from its bytes never touches its saved file', async ($, on) => {
  const host = savedHost(on)
  const bytes = pngBase64(1600, 400)
  const ui = await mountRead($, on, mcpMounted([textBlock('shot'), imageBlock(bytes), textBlock(savedLine(SAVED))]))

  expect(await imageSources(ui)).toEqual([{ png: bytes }])
  expect([host.reads, [...host], host.stats]).toEqual([[], [], []])
})

test('an MCP image block with a JPEG media type is drawn from its saved PNG file', async ($, on) => {
  const host = savedHost(on)
  const ui = await mountRead($, on, mcpMounted([textBlock('shot'), imageBlock(pngBase64(10, 10), 'image/jpeg'), textBlock(savedLine(SAVED))]))

  expect(await imageSources(ui)).toEqual([{ png: pngBase64(300, 100) }])
  expect(host.reads).toEqual([SAVED])
})

test('an MCP image block with a JPEG media type is drawn from its converted saved JPEG file', async ($, on) => {
  const jpg = SAVED_DIR + '/probe-blob-2.jpg'
  const host = savedHost(on, { stat: { [CONFIG]: CONFIG, [jpg]: jpg }, files: { [jpg]: jpegPhoto.base64 } })
  const ui = await mountRead($, on, mcpMounted([imageBlock(pngBase64(10, 10), 'image/jpeg'), textBlock(savedLine(jpg))]))

  expect(await imageSizes(ui)).toEqual([{ width: 64, height: 32 }])
  expect([...host]).toEqual([])
})


const bytesNotDrawn: Array<[string, unknown]> = [
  ['over 2 MiB', imageBlock(pngBase64(10, 10, 2097153))],
  ['not base64', imageBlock('!'.repeat(40))],
  ['without the PNG signature', imageBlock(base64Of(new Uint8Array(33)))],
]

for (const [title, block] of bytesNotDrawn) {
  test('an MCP image block with bytes ' + title + ' is drawn from its saved file', async ($, on) => {
    const host = savedHost(on)
    const ui = await mountRead($, on, mcpMounted([block, textBlock(savedLine(SAVED))]))

    expect(await imageSources(ui)).toEqual([{ png: pngBase64(300, 100) }])
    expect(host.reads).toEqual([SAVED])
  })
}

test('a codemode string output naming a saved file draws that file', async ($, on) => {
  const host = savedHost(on)
  const ui = await mountRead($, on, { tool: 'mcp__codemode__codemode', input: {}, output: 'shot\n' + savedLine(SAVED) })
  const drawn = await drawnNodes(ui)

  expect(drawn.map(node => node.type)).toEqual(['Text', 'Image'])
  expect(drawn[1]?.props).toMatchObject({ source: { png: pngBase64(300, 100) }, columns: 60, rows: 10 })
  expect(String(drawn[1]?.props.alt)).toContain('probe-blob-1.png')
  expect(host.reads).toEqual([SAVED])
})

test('a string output with two saved lines draws two pictures in order', async ($, on) => {
  const second = SAVED_DIR + '/probe-blob-2.png'
  savedHost(on, { stat: { [CONFIG]: CONFIG, [SAVED]: SAVED, [second]: second }, files: { [SAVED]: pngBase64(300, 100), [second]: pngBase64(100, 300) } })
  const ui = await mountRead($, on, mcpMounted('a\n' + savedLine(SAVED) + '\nb\n' + savedLine(second)))

  expect(await imageSources(ui)).toEqual([{ png: pngBase64(300, 100) }, { png: pngBase64(100, 300) }])
})

test('a saved line in a text block that follows no image block is a picture of its own', async ($, on) => {
  savedHost(on)
  const ui = await mountRead($, on, mcpMounted([textBlock('a'), textBlock(savedLine(SAVED)), textBlock('b')]))

  expect(await imageSources(ui)).toEqual([{ png: pngBase64(300, 100) }])
})

test('a saved line after a text block that follows an image block is a picture of its own', async ($, on) => {
  savedHost(on)
  const bytes = pngBase64(1600, 400)
  const ui = await mountRead($, on, mcpMounted([imageBlock(bytes), textBlock('between'), textBlock(savedLine(SAVED))]))

  expect(await imageSources(ui)).toEqual([{ png: bytes }, { png: pngBase64(300, 100) }])
})

test('pictures keep output order across bytes and files', async ($, on) => {
  const second = SAVED_DIR + '/probe-blob-2.png'
  const third = SAVED_DIR + '/probe-blob-3.png'
  const [a, b, c, d] = [pngBase64(10, 10), pngBase64(20, 20), pngBase64(30, 30), pngBase64(40, 40)]
  const stat = { [CONFIG]: CONFIG, [SAVED]: SAVED, [second]: second, [third]: third }
  savedHost(on, { stat, files: { [SAVED]: a, [second]: b, [third]: c } })
  const output = [imageBlock(d), textBlock(savedLine(SAVED)), textBlock(savedLine(second)), imageBlock(pngBase64(10, 10), 'image/jpeg'), textBlock(savedLine(third))]
  const ui = await mountRead($, on, mcpMounted(output))

  expect(await imageSources(ui)).toEqual([{ png: d }, { png: b }, { png: c }])
})

test('a saved file that cannot be read is left out and the other pictures are drawn', async ($, on) => {
  const second = SAVED_DIR + '/probe-blob-2.png'
  savedHost(on, { stat: { [CONFIG]: CONFIG, [SAVED]: SAVED, [second]: second }, files: { [SAVED]: new Error('EIO'), [second]: pngBase64(20, 20) } })
  const ui = await mountRead($, on, mcpMounted(savedLine(SAVED) + '\n' + savedLine(second)))

  expect(await imageSources(ui)).toEqual([{ png: pngBase64(20, 20) }])
})

test('a saved line in a Bash tool output adds nothing and touches no file', async ($, on) => {
  const host = savedHost(on)
  const ui = await mountRead($, on, { tool: 'Bash', input: {}, output: savedLine(SAVED) })

  expect(await ui.findAll({ type: 'Image' })).toEqual([])
  expect([host.reads, host.stats]).toEqual([[], []])
})

test('a saved line on a desktop surface touches no file', async ($, on) => {
  const host = savedHost(on)
  const ui = await mountRead($, on, mcpMounted(savedLine(SAVED), { surface: 'desktop' }))

  expect(await ui.findAll({ type: 'Image' })).toEqual([])
  expect([host.reads, host.stats]).toEqual([[], []])
})

// The host hands `fs.stat` the normalized path, so a spelling with dots or doubled slashes is observable only as the path it collapses to.
const NORMALIZED = SAVED_DIR + '/a.png'
const collapsesInside: HostAnswers = { stat: { [CONFIG]: CONFIG, [NORMALIZED]: SAVED } }
const itself = (path: string): HostAnswers => ({ stat: { [CONFIG]: CONFIG, [path]: path } })

const refused: Array<[string, string, HostAnswers]> = [
  ['a relative path', 'projects/p/s/tool-results/a.png', {}],
  ['a dot-dot segment that resolves inside', SAVED_DIR + '/../tool-results/a.png', collapsesInside],
  ['a dot segment that resolves inside', SAVED_DIR + '/./a.png', collapsesInside],
  ['an empty segment that resolves inside', SAVED_DIR + '//a.png', collapsesInside],
  ['another root', '/other/projects/p/s/tool-results/a.png', itself('/other/projects/p/s/tool-results/a.png')],
  ['a wrong first segment under the root', '/cfg/other/p/s/tool-results/a.png', itself('/cfg/other/p/s/tool-results/a.png')],
  ['a session folder but not tool-results', '/cfg/projects/p/s/a.png', itself('/cfg/projects/p/s/a.png')],
  ['a session subfolder other than tool-results', '/cfg/projects/p/s/other/a.png', itself('/cfg/projects/p/s/other/a.png')],
  ['a folder below tool-results', SAVED_DIR + '/deeper/a.png', itself(SAVED_DIR + '/deeper/a.png')],
  ['a project folder directly', '/cfg/projects/p/tool-results/a.png', itself('/cfg/projects/p/tool-results/a.png')],
  ['a symbolic link that lands outside', SAVED, { stat: { [CONFIG]: CONFIG, [SAVED]: '/etc/hosts.png' } }],
  ['a link that lands in a sibling folder sharing the root prefix', SAVED, { stat: { [CONFIG]: CONFIG, [SAVED]: '/cfg-evil/projects/p/s/tool-results/probe-blob-1.png' } }],
  ['a link that lands in a folder whose name only starts with the root', SAVED, { stat: { [CONFIG]: CONFIG, [SAVED]: '/cfgXprojects/p/s/tool-results/f.png' } }],
  ['no realPath', SAVED, { stat: { [CONFIG]: CONFIG, [SAVED]: null } }],
  ['a stat that rejects for the file', SAVED, { stat: { [CONFIG]: CONFIG, [SAVED]: new Error('EACCES') } }],
  ['a stat that rejects for the root', SAVED, { stat: { [CONFIG]: new Error('EACCES'), [SAVED]: SAVED } }],
  ['a missing file', SAVED, { stat: { [CONFIG]: CONFIG } }],
  ['an env.get that rejects', SAVED, { vars: { CLAUDE_CONFIG_DIR: new Error('denied') } }],
  ['no config dir and no home', SAVED, { vars: {} }],
]

for (const [title, path, answers] of refused) {
  test('a saved line naming ' + title + ' is never read', async ($, on) => {
    const host = savedHost(on, answers)
    const ui = await mountRead($, on, mcpMounted('shot\n' + savedLine(path)))

    expect(await ui.findAll({})).toHaveLength(1)
    expect([host.reads, [...host]]).toEqual([[], []])
  })
}

test('the folder root falls back to the home folder .claude when no config dir is set', async ($, on) => {
  const home = '/home/me/.claude/projects/p/s/tool-results/a.png'
  const host = savedHost(on, { vars: { HOME: '/home/me' }, stat: { '/home/me/.claude': '/home/me/.claude', [home]: home }, files: { [home]: pngBase64(20, 20) } })
  const ui = await mountRead($, on, mcpMounted(savedLine(home)))

  expect(await imageSources(ui)).toEqual([{ png: pngBase64(20, 20) }])
  expect(host.reads).toEqual([home])
})

test('a config dir spelled with a trailing slash still draws a saved file', async ($, on) => {
  const host = savedHost(on, { vars: { CLAUDE_CONFIG_DIR: '/cfg/' } })
  const ui = await mountRead($, on, mcpMounted(savedLine(SAVED)))

  expect(await imageSources(ui)).toEqual([{ png: pngBase64(300, 100) }])
  expect(host.reads).toEqual([SAVED])
})

test('a path whose spelling is outside but whose realPath is inside is read from its realPath', async ($, on) => {
  const alias = '/alias/projects/p/s/tool-results/a.png'
  const host = savedHost(on, { stat: { [CONFIG]: CONFIG, [alias]: SAVED } })
  const ui = await mountRead($, on, mcpMounted(savedLine(alias)))

  expect(await imageSources(ui)).toEqual([{ png: pngBase64(300, 100) }])
  expect(host.reads).toEqual([SAVED])
})

test('a root whose realPath differs from its spelling guards by the realPath', async ($, on) => {
  const real = '/real/cfg/projects/p/s/tool-results/probe-blob-1.png'
  const host = savedHost(on, { stat: { [CONFIG]: '/real/cfg', [SAVED]: real }, files: { [real]: pngBase64(20, 20) } })
  const ui = await mountRead($, on, mcpMounted(savedLine(SAVED)))

  expect(await imageSources(ui)).toEqual([{ png: pngBase64(20, 20) }])
  expect(host.reads).toEqual([real])
})

test('a PNG file with an upper case extension is drawn', async ($, on) => {
  const upper = SAVED_DIR + '/a.PNG'
  savedHost(on, { stat: { [CONFIG]: CONFIG, [upper]: upper }, files: { [upper]: pngBase64(20, 20) } })
  const ui = await mountRead($, on, mcpMounted(savedLine(upper)))

  expect(await imageSources(ui)).toEqual([{ png: pngBase64(20, 20) }])
})

const unreadable: Array<[string, NonNullable<HostAnswers['files']>]> = [
  ['without the PNG signature', { [SAVED]: base64Of(new Uint8Array(40)) }],
]

for (const [title, files] of unreadable) {
  test('a saved PNG ' + title + ' is left undrawn', async ($, on) => {
    const host = savedHost(on, { files })
    const ui = await mountRead($, on, mcpMounted(savedLine(SAVED)))

    expect(await ui.findAll({})).toHaveLength(1)
    expect(host.reads).toEqual([SAVED])
    expect([...host]).toEqual([])
  })
}

for (const path of [SAVED_DIR + '/a.txt', SAVED_DIR + '/a', SAVED_DIR + '/a.png.txt']) {
  test('a saved file named ' + path.split('/').pop() + ' is neither stat-ed nor read', async ($, on) => {
    const host = savedHost(on)
    const ui = await mountRead($, on, mcpMounted(savedLine(path)))

    expect(await ui.findAll({})).toHaveLength(1)
    expect([host.reads, host.stats, [...host]]).toEqual([[], [], []])
  })
}

const savedFormats: Array<[string, Fixture]> = [
  ['jpg', jpegPhoto],
  ['JPEG', jpegPhoto],
  ['gif', gifPhoto],
  ['webp', webpPhoto],
]

for (const [extension, fixture] of savedFormats) {
  test('a saved .' + extension + ' file is converted by the core and drawn', async ($, on) => {
    const path = SAVED_DIR + '/a.' + extension
    const host = savedHost(on, { stat: { [CONFIG]: CONFIG, [path]: path }, files: { [path]: fixture.base64 } })
    const ui = await mountRead($, on, mcpMounted(savedLine(path)))

    expect(await imageSizes(ui)).toEqual([{ width: fixture.width, height: fixture.height }])
    expect(host.reads).toEqual([path])
    expect([...host]).toEqual([])
  })
}

test('a saved JPEG whose bytes are no picture is left out', async ($, on) => {
  const path = SAVED_DIR + '/a.jpg'
  savedHost(on, { stat: { [CONFIG]: CONFIG, [path]: path }, files: { [path]: base64Of(new Uint8Array(40)) } })
  const ui = await mountRead($, on, mcpMounted(savedLine(path)))

  expect(await ui.findAll({})).toHaveLength(1)
})


test('a document block holding a valid PNG source draws nothing', async ($, on) => {
  const ui = await mountRead($, on, mcpMounted([{ type: 'document', source: { type: 'base64', media_type: 'image/png', data: pngBase64(10, 10) } }]))

  expect(await ui.findAll({})).toHaveLength(1)
})

const THREE = ['a', 'b', 'c'].map(name => SAVED_DIR + '/' + name + '.png')
const threeFiles = { a: pngBase64(10, 10), b: pngBase64(20, 20), c: pngBase64(30, 30) }
const threeHost = (on: Parameters<TestBody>[1]) =>
  savedHost(on, {
    stat: { [CONFIG]: CONFIG, ...Object.fromEntries(THREE.map(path => [path, path])) },
    files: Object.fromEntries(THREE.map((path, index) => [path, [threeFiles.a, threeFiles.b, threeFiles.c][index] ?? ''])),
  })
const threeLines = () => textBlock(THREE.map(savedLine).join('\n'))

test('an image block whose bytes do not draw takes its first saved line as its file and draws every further line after it', async ($, on) => {
  const host = threeHost(on)
  const ui = await mountRead($, on, mcpMounted([imageBlock('!'.repeat(40)), threeLines()]))

  expect(await imageSources(ui)).toEqual([{ png: threeFiles.a }, { png: threeFiles.b }, { png: threeFiles.c }])
  expect(host.reads).toEqual(THREE)
})

test('an image block whose bytes draw is followed by every saved line but the first, each drawn in order', async ($, on) => {
  const host = threeHost(on)
  const bytes = pngBase64(1600, 400)
  const ui = await mountRead($, on, mcpMounted([imageBlock(bytes), threeLines()]))

  expect(await imageSources(ui)).toEqual([{ png: bytes }, { png: threeFiles.b }, { png: threeFiles.c }])
  expect(host.reads).toEqual([THREE[1], THREE[2]])
})

const OVER = 2097153
const oversizeBase64 = (width = 4000, height = 3000, size = OVER) => pngBase64(width, height, size)
const oversizeRead = (file_path = '/repo/full.png', width = 4000, height = 3000) => ({ input: { file_path }, output: imageOutput(oversizeBase64(width, height)) })
const bigBase64 = (width = 1100, height = 650) => toBase64(storedPng(width, height))
const noiseBase64 = () => toBase64(storedPng(1024, 1024, 'noise'))
const imageSizes = async (ui: Awaited<ReturnType<typeof mountRead>>) =>
  (await imageSources(ui)).flatMap(source => (typeof source === 'object' && source !== null && 'png' in source && typeof source.png === 'string' ? [pngSizeOf(source.png)] : []))

test('a saved PNG over 2 MiB decoded is shrunk by the core from its checked path and drawn', async ($, on) => {
  const host = savedHost(on, { files: { [SAVED]: bigBase64() } })
  const ui = await mountRead($, on, mcpMounted(savedLine(SAVED)))

  expect(await imageSizes(ui)).toEqual([{ width: 1024, height: 605 }])
  expect(host.reads).toEqual([SAVED])
  expect([...host]).toEqual([])
})

test('a saved PNG over 2 MiB decoded named by an alias spelling is read from its real path only', async ($, on) => {
  const alias = '/alias/projects/p/s/tool-results/a.png'
  const host = savedHost(on, { stat: { [CONFIG]: CONFIG, [alias]: SAVED }, files: { [SAVED]: bigBase64() } })
  const ui = await mountRead($, on, mcpMounted(savedLine(alias)))

  expect(await imageSizes(ui)).toEqual([{ width: 1024, height: 605 }])
  expect(host.reads).toEqual([SAVED])
})

test('a saved PNG that fs.read rejects is left out', async ($, on) => {
  const host = savedHost(on, { files: { [SAVED]: new Error('file too large') } })
  const ui = await mountRead($, on, mcpMounted(savedLine(SAVED)))

  expect(await ui.findAll({})).toHaveLength(1)
  expect([...host]).toEqual([])
})

test('a saved PNG over 2 MiB that is 1024x768 keeps its size', async ($, on) => {
  savedHost(on, { files: { [SAVED]: bigBase64(1024, 768) } })
  const ui = await mountRead($, on, mcpMounted(savedLine(SAVED)))

  expect(await imageSizes(ui)).toEqual([{ width: 1024, height: 768 }])
})

test('a saved PNG of exactly 2 MiB decoded is drawn from its bytes with no process', async ($, on) => {
  const exact = oversizeBase64(300, 100, OVER - 1)
  const host = savedHost(on, { files: { [SAVED]: exact } })
  const ui = await mountRead($, on, mcpMounted(savedLine(SAVED)))

  const drawn = (await imageSources(ui)).flatMap(source => (typeof source === 'object' && source !== null && 'png' in source && typeof source.png === 'string' ? [source.png.length] : []))

  expect(drawn).toEqual([exact.length])
  expect([...host]).toEqual([])
})

test('a saved PNG under the limit without the PNG signature is not converted', async ($, on) => {
  const host = savedHost(on, { files: { [SAVED]: base64Of(new Uint8Array(40)) } })
  const ui = await mountRead($, on, mcpMounted(savedLine(SAVED)))

  expect(await ui.findAll({})).toHaveLength(1)
  expect([...host]).toEqual([])
})

test('a saved PNG whose converted result is still over 2 MiB draws nothing while the other pictures of the row are drawn', async ($, on) => {
  const [first, second, third] = THREE
  savedHost(on, {
    stat: { [CONFIG]: CONFIG, ...Object.fromEntries(THREE.map(path => [path, path])) },
    files: { [first ?? '']: noiseBase64(), [second ?? '']: threeFiles.b, [third ?? '']: threeFiles.c },
  })
  const ui = await mountRead($, on, mcpMounted([threeLines()]))

  expect(await imageSources(ui)).toEqual([{ png: threeFiles.b }, { png: threeFiles.c }])
})

test('a path outside the saved folders is never read even when its PNG would be over 2 MiB', async ($, on) => {
  const outside = '/elsewhere/big.png'
  const host = savedHost(on, { stat: { [CONFIG]: CONFIG, [outside]: outside }, files: { [outside]: bigBase64() } })
  const ui = await mountRead($, on, mcpMounted(savedLine(outside)))

  expect(await ui.findAll({})).toHaveLength(1)
  expect([host.reads, [...host]]).toEqual([[], []])
})

test('a PNG Read over 2 MiB is shrunk by the core from its output bytes and drawn under the engine row', async ($, on) => {
  const runs = answerHost(on)
  const ui = await mountRead($, on, { input: { file_path: '/repo/full.png' }, output: imageOutput(bigBase64()) })
  const drawn = (await ui.findAll({})).filter(node => node.type === 'Text' || node.type === 'Image')

  expect(drawn.map(node => node.type)).toEqual(['Text', 'Image'])
  expect(await imageSizes(ui)).toEqual([{ width: 1024, height: 605 }])
  expect(drawn[1]?.props).toMatchObject({ columns: 60, rows: 18 })
  expect([runs, runs.reads, runs.writes]).toEqual([[], [], []])
})

test('a PNG Read of exactly 2 MiB decoded is drawn from its bytes with no process', async ($, on) => {
  const runs = answerHost(on)
  const ui = await mountRead($, on, { output: imageOutput(pngBase64(10, 10, 2097152)) })

  expect(await ui.findAll({ type: 'Image' })).toHaveLength(1)
  expect(runs).toEqual([])
})

const oversizeNoProcess: Array<[string, Mounted]> = [
  ['a relative file path', oversizeRead('full.png')],
  ['no file path', { input: {}, output: oversizeRead().output }],
  ['bytes over 2 MiB with no PNG signature', { output: imageOutput(base64Of(new Uint8Array(OVER))) }],
  ['bytes under 2 MiB with no PNG signature', { output: imageOutput(base64Of(new Uint8Array(40))) }],
  ['a PNG over 2 MiB off the terminal', { ...oversizeRead(), surface: 'desktop' }],
]

for (const [title, mounted] of oversizeNoProcess) {
  test('a PNG Read with ' + title + ' runs no process', async ($, on) => {
    const runs = answerHost(on)
    const ui = await mountRead($, on, mounted)

    expect(runs).toEqual([])
    expect(runs.writes).toEqual([])
    expect(await ui.findAll({ type: 'Image' })).toHaveLength(0)
  })
}

test('a PNG Read over 2 MiB whose bytes are no picture renders the engine row alone', async ($, on) => {
  const ui = await mountRead($, on, oversizeRead())
  const drawn = await ui.findAll({})

  expect(drawn).toHaveLength(1)
  expect(drawn[0]).toMatchObject({ type: 'Text', text: 'engine row' })
})

test('a PNG Read over 2 MiB whose converted result is still over 2 MiB renders the engine row alone', async ($, on) => {
  const ui = await mountRead($, on, { input: { file_path: '/repo/noise.png' }, output: imageOutput(noiseBase64()) })

  expect(await ui.findAll({})).toHaveLength(1)
})

test('a PNG Read over 2 MiB whose path holds a glob character is converted from its bytes', async ($, on) => {
  const ui = await mountRead($, on, { input: { file_path: '/repo/full[1].png' }, output: imageOutput(bigBase64()) })

  expect(await imageSizes(ui)).toEqual([{ width: 1024, height: 605 }])
})

type GroupCall = {
  tool: string
  input: unknown
  output?: unknown
  isRunning?: boolean
  isErrored?: boolean
  isInterrupted?: boolean
  tool_use_id?: string | undefined
}

type MountedGroup = {
  surface?: 'terminal' | 'desktop'
  isActive?: boolean
  isExpanded?: boolean
  calls: GroupCall[]
}

async function mountGroup($: Engine, on: Parameters<TestBody>[1], mounted: MountedGroup) {
  on('ui.render', { component: 'ToolGroup' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text key="engine-group">engine group</Text>
  })

  return $.ui.mount({
    plugin: 'image-render',
    surface: mounted.surface ?? 'terminal',
    component: 'ToolGroup',
    props: {
      calls: mounted.calls.map((call, index) => ({
        tool_use_id: 'toolu_g' + String(index),
        isRunning: false,
        isErrored: false,
        isInterrupted: false,
        ...call,
      })),
      isActive: mounted.isActive ?? false,
      isExpanded: mounted.isExpanded ?? false,
    },
    viewport: VIEWPORT,
  } as never)
}

const pngRead = (base64: string, filePath = '/repo/shot.png', more: Partial<GroupCall> = {}): GroupCall => ({
  tool: 'Read',
  input: { file_path: filePath },
  output: imageOutput(base64),
  ...more,
})
const textRead: GroupCall = {
  tool: 'Read',
  input: { file_path: '/repo/notes.txt' },
  output: { type: 'text', file: { filePath: '/repo/notes.txt', content: 'hello', numLines: 1, startLine: 1, totalLines: 1 } },
}
const grep: GroupCall = { tool: 'Grep', input: { pattern: 'x' }, output: { mode: 'content', numFiles: 0, filenames: [] } }

for (const isActive of [true, false]) {
  test('a folded group holding a finished PNG Read draws the picture under the group line, active ' + String(isActive), async ($, on) => {
    const base64 = pngBase64(1600, 400)
    const ui = await mountGroup($, on, { isActive, calls: [pngRead(base64)] })
    const drawn = await drawnNodes(ui)

    expect(drawn.map(node => node.type)).toEqual(['Text', 'Image'])
    expect(drawn[0]).toMatchObject({ text: 'engine group' })
    expect(drawn[1]?.props).toMatchObject({ source: { png: base64 }, columns: 60, rows: 8 })
    expect(String(drawn[1]?.props.alt)).toContain('shot.png')
  })
}

const undrawnGroups: Array<[string, MountedGroup]> = [
  ['an expanded group', { isExpanded: true, calls: [pngRead(pngBase64(1600, 400))] }],
  ['a group whose only image call is running', { calls: [pngRead(pngBase64(1600, 400), '/repo/shot.png', { isRunning: true })] }],
  ['a group whose only image call errored', { calls: [pngRead(pngBase64(1600, 400), '/repo/shot.png', { isErrored: true })] }],
  ['a group whose only image call was interrupted', { calls: [pngRead(pngBase64(1600, 400), '/repo/shot.png', { isInterrupted: true })] }],
  ['a group of a text Read and a Grep', { calls: [textRead, grep] }],
  ['a group with no calls', { calls: [] }],
  ['a group on the desktop surface', { surface: 'desktop', calls: [pngRead(pngBase64(1600, 400))] }],
]

for (const [title, mounted] of undrawnGroups) {
  test('a group renders only what the engine draws: ' + title, async ($, on) => {
    const ui = await mountGroup($, on, mounted)
    const drawn = await drawnNodes(ui)

    expect(drawn).toHaveLength(1)
    expect(drawn[0]).toMatchObject({ type: 'Text', text: 'engine group' })
  })
}

test('a group of two PNG Reads around a Grep draws both pictures in call order', async ($, on) => {
  const first = pngBase64(1600, 400)
  const second = pngBase64(400, 1600)
  const ui = await mountGroup($, on, { calls: [pngRead(first, '/repo/a.png'), grep, pngRead(second, '/repo/b.png')] })
  const drawn = await drawnNodes(ui)

  expect(drawn.map(node => node.type)).toEqual(['Text', 'Image', 'Image'])
  expect(drawn[0]).toMatchObject({ text: 'engine group' })
  expect(drawn[1]?.props).toMatchObject({ source: { png: first }, columns: 60, rows: 8 })
  expect(String(drawn[1]?.props.alt)).toContain('a.png')
  expect(drawn[2]?.props).toMatchObject({ source: { png: second }, columns: 16, rows: 32 })
  expect(String(drawn[2]?.props.alt)).toContain('b.png')
})

test('a group skips an errored image call and draws only the finished one after it', async ($, on) => {
  const failed = pngBase64(1600, 400)
  const finished = pngBase64(400, 1600)
  const ui = await mountGroup($, on, { calls: [pngRead(failed, '/repo/a.png', { isErrored: true }), pngRead(finished, '/repo/b.png')] })
  const images = await ui.findAll({ type: 'Image' })

  expect(images.map(node => node.props.source)).toEqual([{ png: finished }])
})

test('an MCP call in a folded group draws its PNG block under the group line', async ($, on) => {
  const base64 = pngBase64(1600, 400)
  const output = [textBlock('shot'), imageBlock(base64)]
  const ui = await mountGroup($, on, { calls: [{ tool: MCP_TOOL, input: {}, output }] })
  const drawn = await drawnNodes(ui)

  expect(drawn.map(node => node.type)).toEqual(['Text', 'Image'])
  expect(drawn[1]?.props).toMatchObject({ source: { png: base64 }, columns: 60, rows: 8 })
  expect(String(drawn[1]?.props.alt)).toContain(MCP_TOOL)
})

const REDRAWS = 10
const mcpOutput = (path: string) => 'shot\n' + savedLine(path)
const SECOND = SAVED_DIR + '/probe-blob-2.png'
const JPEG_FILE = SAVED_DIR + '/probe-blob-3.jpg'

type MountedRow = Pick<Awaited<ReturnType<typeof mountRead>>, 'redraw'>

/** The props `mountRead` gives a finished MCP row, so a test can redraw a row it mounted running. */
const finishedProps = (output: unknown, toolUseId = 'toolu_9') => ({
  tool_use_id: toolUseId,
  tool: MCP_TOOL,
  input: {},
  isRunning: false,
  isErrored: false,
  isInterrupted: false,
  output,
})

async function redrawTimes(ui: MountedRow, times: number): Promise<void> {
  for (let drawn = 0; drawn < times; drawn += 1) await ui.redraw()
}

test('a finished call drawn ten times reads its saved picture once and draws the same picture each time', async ($, on) => {
  const host = savedHost(on)
  const ui = await mountRead($, on, mcpMounted(mcpOutput(SAVED)))
  const first = await imageSources(ui)
  for (let drawn = 0; drawn < REDRAWS; drawn += 1) {
    await ui.redraw()
    expect(await imageSources(ui)).toEqual(first)
  }

  expect(first).toEqual([{ png: pngBase64(300, 100) }])
  expect(host.reads).toEqual([SAVED])
})

test('a finished call whose saved picture is converted stays as read after ten more draws', async ($, on) => {
  const host = savedHost(on, { stat: { [CONFIG]: CONFIG, [JPEG_FILE]: JPEG_FILE }, files: { [JPEG_FILE]: jpegPhoto.base64 } })
  const ui = await mountRead($, on, mcpMounted(mcpOutput(JPEG_FILE)))
  const first = await imageSources(ui)
  const readsAfterFirst = [...host.reads]
  await redrawTimes(ui, REDRAWS)

  expect(first).toHaveLength(1)
  expect(readsAfterFirst).not.toEqual([])
  expect(host.reads).toEqual(readsAfterFirst)
  expect(await imageSources(ui)).toEqual(first)
})

test('a finished call drawn in a collapsed group and in its own row reads its saved picture once', async ($, on) => {
  const host = savedHost(on)
  on('ui.render', { component: 'ToolUse' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text key="engine-row">engine row</Text>
  })
  on('ui.render', { component: 'ToolGroup' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text key="engine-group">engine group</Text>
  })
  const mount = (component: 'ToolUse' | 'ToolGroup', props: unknown) => $.ui.mount({ plugin: 'image-render', surface: 'terminal', component, props, viewport: VIEWPORT } as never)
  const row = await mount('ToolUse', finishedProps(mcpOutput(SAVED)))
  const group = await mount('ToolGroup', { calls: [finishedProps(mcpOutput(SAVED))], isActive: false, isExpanded: false })
  await redrawTimes(group, 2)
  await redrawTimes(row, 2)

  expect(await imageSources(group)).toEqual([{ png: pngBase64(300, 100) }])
  expect(await imageSources(row)).toEqual([{ png: pngBase64(300, 100) }])
  expect(host.reads).toEqual([SAVED])
})

test('a finished call drawn while running and then finished reads its saved picture once', async ($, on) => {
  const host = savedHost(on)
  const ui = await mountRead($, on, mcpMounted(mcpOutput(SAVED), { state: { isRunning: true } }))
  await redrawTimes(ui, 2)

  expect(await ui.findAll({ type: 'Image' })).toEqual([])
  expect(host.reads).toEqual([])

  await ui.redraw(finishedProps(mcpOutput(SAVED)) as never)
  await redrawTimes(ui, 2)

  expect(await imageSources(ui)).toEqual([{ png: pngBase64(300, 100) }])
  expect(host.reads).toEqual([SAVED])
})

test('a finished call is not read while its row errored, and is read once when drawn finished', async ($, on) => {
  const host = savedHost(on)
  const ui = await mountRead($, on, mcpMounted(mcpOutput(SAVED), { state: { isErrored: true } }))
  await redrawTimes(ui, 2)

  expect(host.reads).toEqual([])

  await ui.redraw(finishedProps(mcpOutput(SAVED)) as never)

  expect(host.reads).toEqual([SAVED])
})

test('a finished call reads its saved picture once for each of two different calls', async ($, on) => {
  const host = savedHost(on, { stat: { [CONFIG]: CONFIG, [SAVED]: SAVED, [SECOND]: SECOND }, files: { [SAVED]: pngBase64(300, 100), [SECOND]: pngBase64(100, 300) } })
  const first = await mountRead($, on, mcpMounted(mcpOutput(SAVED)))
  const second = await $.ui.mount({ plugin: 'image-render', surface: 'terminal', component: 'ToolUse', props: finishedProps(mcpOutput(SECOND), 'toolu_10'), viewport: VIEWPORT } as never)
  await redrawTimes(first, 3)
  await redrawTimes(second, 3)

  expect(await imageSources(first)).toEqual([{ png: pngBase64(300, 100) }])
  expect(await imageSources(second)).toEqual([{ png: pngBase64(100, 300) }])
  expect([...host.reads].sort()).toEqual([SAVED, SECOND])
})

test('a finished call in a group with no tool_use_id still draws its picture', async ($, on) => {
  const host = savedHost(on)
  const ui = await mountGroup($, on, { calls: [{ tool: MCP_TOOL, input: {}, output: mcpOutput(SAVED), tool_use_id: undefined }] })
  await redrawTimes(ui, 2)

  expect(await imageSources(ui)).toEqual([{ png: pngBase64(300, 100) }])
  expect(host.reads).not.toEqual([])
})

test('a finished call whose saved picture fails to read is read again on the next draw, and once read is not read again', async ($, on) => {
  const files: Record<string, string | Error> = { [SAVED]: new Error('EIO') }
  const host = savedHost(on, { files })
  const ui = await mountRead($, on, mcpMounted(mcpOutput(SAVED)))

  expect(host.reads).toEqual([SAVED])
  expect(await imageSources(ui)).toEqual([])

  files[SAVED] = pngBase64(300, 100)
  await ui.redraw()

  expect(host.reads).toEqual([SAVED, SAVED])
  expect(await imageSources(ui)).toEqual([{ png: pngBase64(300, 100) }])

  await redrawTimes(ui, REDRAWS)

  expect(host.reads).toEqual([SAVED, SAVED])
  expect(await imageSources(ui)).toEqual([{ png: pngBase64(300, 100) }])
})

test('a finished call whose saved picture fails to stat draws the picture on a later draw', async ($, on) => {
  const stat: Record<string, string | null | Error> = { [CONFIG]: CONFIG, [SAVED]: new Error('EIO') }
  const host = savedHost(on, { stat })
  const ui = await mountRead($, on, mcpMounted(mcpOutput(SAVED)))

  expect(host.reads).toEqual([])
  expect(await imageSources(ui)).toEqual([])

  stat[SAVED] = SAVED
  await ui.redraw()

  expect(await imageSources(ui)).toEqual([{ png: pngBase64(300, 100) }])
  expect(host.reads).toEqual([SAVED])

  await redrawTimes(ui, REDRAWS)

  expect(host.reads).toEqual([SAVED])
})

test('a finished MCP call whose output is text only, drawn ten times, renders exactly the engine row each time', async ($, on) => {
  const host = savedHost(on)
  const ui = await mountRead($, on, mcpMounted('nothing to draw here'))
  for (let drawn = 0; drawn < REDRAWS; drawn += 1) {
    await ui.redraw()
    const nodes = await drawnNodes(ui)

    expect(nodes).toHaveLength(1)
    expect(nodes[0]).toMatchObject({ type: 'Text', text: 'engine row' })
  }

  expect(host.reads).toEqual([])
})

test('a finished call whose saved file the core refuses is read again on each draw and renders exactly the engine row', async ($, on) => {
  const notPicture = toBase64(new TextEncoder().encode('this is no picture at all'))
  const host = savedHost(on, { stat: { [CONFIG]: CONFIG, [JPEG_FILE]: JPEG_FILE }, files: { [JPEG_FILE]: notPicture } })
  const ui = await mountRead($, on, mcpMounted(mcpOutput(JPEG_FILE)))
  const readsAfterFirst = [...host.reads]
  await redrawTimes(ui, REDRAWS)
  const nodes = await drawnNodes(ui)

  expect(readsAfterFirst).toEqual([JPEG_FILE])
  expect(host.reads).toEqual(Array(REDRAWS + 1).fill(JPEG_FILE))
  expect(nodes).toHaveLength(1)
  expect(nodes[0]).toMatchObject({ type: 'Text', text: 'engine row' })
})

test('a finished call first drawn with no output and with a text-only output draws its picture once the output carries it, then reads nothing more', async ($, on) => {
  const host = savedHost(on)
  const ui = await mountRead($, on, mcpMounted(undefined))

  expect(await imageSources(ui)).toEqual([])

  await ui.redraw(finishedProps('nothing to draw here') as never)

  expect(await imageSources(ui)).toEqual([])
  expect(host.reads).toEqual([])

  await ui.redraw(finishedProps(mcpOutput(SAVED)) as never)

  expect(await imageSources(ui)).toEqual([{ png: pngBase64(300, 100) }])
  expect(host.reads).toEqual([SAVED])

  await redrawTimes(ui, REDRAWS)

  expect(await imageSources(ui)).toEqual([{ png: pngBase64(300, 100) }])
  expect(host.reads).toEqual([SAVED])
})

test('a finished call whose saved file is first no picture draws the picture when a later draw reads one', async ($, on) => {
  const files: Record<string, string | Error> = { [SAVED]: toBase64(new TextEncoder().encode('this is no picture at all')) }
  const host = savedHost(on, { files })
  const ui = await mountRead($, on, mcpMounted(mcpOutput(SAVED)))

  expect(host.reads).toEqual([SAVED])
  expect(await imageSources(ui)).toEqual([])

  files[SAVED] = pngBase64(300, 100)
  await ui.redraw()

  expect(host.reads).toEqual([SAVED, SAVED])
  expect(await imageSources(ui)).toEqual([{ png: pngBase64(300, 100) }])
})

test('a finished call with an empty tool_use_id beside another with an empty one each draws its own picture', async ($, on) => {
  const wide = pngBase64(1600, 400)
  const tall = pngBase64(400, 1600)
  const ui = await mountGroup($, on, { calls: [pngRead(wide, '/repo/a.png', { tool_use_id: '' }), pngRead(tall, '/repo/b.png', { tool_use_id: '' })] })
  await redrawTimes(ui, 2)

  expect(await imageSources(ui)).toEqual([{ png: wide }, { png: tall }])
})

const mountOverlapping = ($: Engine, on: Parameters<TestBody>[1]) => {
  on('ui.render', { component: 'ToolUse' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text key="[MASKED by secret-mask: original value hidden for security]">engine row</Text>
  })
  on('ui.render', { component: 'ToolGroup' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text key="[MASKED by secret-mask: original value hidden for security]">engine group</Text>
  })

  return (component: 'ToolUse' | 'ToolGroup', props: unknown) => $.ui.mount({ plugin: 'image-render', surface: 'terminal', component, props, viewport: VIEWPORT } as never)
}

test('a finished call whose row works out no picture does not leave an overlapping group of the same call drawing nothing', async ($, on) => {
  const notPicture = toBase64(new TextEncoder().encode('this is no picture at all'))
  const host = savedHost(on, { stat: { [CONFIG]: CONFIG, [SAVED]: SAVED, [JPEG_FILE]: JPEG_FILE }, files: { [SAVED]: pngBase64(300, 100), [JPEG_FILE]: notPicture } })
  const mount = mountOverlapping($, on)
  const [row, group] = await Promise.all([
    mount('ToolUse', finishedProps(mcpOutput(JPEG_FILE))),
    mount('ToolGroup', { calls: [finishedProps(mcpOutput(SAVED))], isActive: false, isExpanded: false }),
  ])

  expect(await imageSources(group)).toEqual([{ png: pngBase64(300, 100) }])
  expect(await imageSources(row)).toEqual([])
  expect(host.reads).toContain(SAVED)
})

test('a finished call drawn by two overlapping renders reads its saved picture once and both draw it', async ($, on) => {
  const host = savedHost(on)
  const mount = mountOverlapping($, on)
  const [row, group] = await Promise.all([
    mount('ToolUse', finishedProps(mcpOutput(SAVED))),
    mount('ToolGroup', { calls: [finishedProps(mcpOutput(SAVED))], isActive: false, isExpanded: false }),
  ])

  expect(await imageSources(row)).toEqual([{ png: pngBase64(300, 100) }])
  expect(await imageSources(group)).toEqual([{ png: pngBase64(300, 100) }])
  expect(host.reads).toEqual([SAVED])
})
