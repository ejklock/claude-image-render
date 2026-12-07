import { expect } from 'claude-code/testing'
import type { Engine, TestBody } from 'claude-code/testing'

export const VIEWPORT = { columns: 120, rows: 40 }

export const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

export function pngBytes(width: number, height: number, size = 33): Uint8Array {
  const bytes = new Uint8Array(size)
  const view = new DataView(bytes.buffer)
  bytes.set(SIGNATURE, 0)
  bytes.set([0x49, 0x48, 0x44, 0x52], 12)
  view.setUint32(16, width)
  view.setUint32(20, height)

  return bytes
}

export const base64Of = (bytes: Uint8Array) => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
export const pngBase64 = (width: number, height: number, size?: number) => base64Of(pngBytes(width, height, size))

export type Mounted = {
  surface?: 'terminal' | 'desktop'
  tool?: string
  input?: unknown
  state?: { isRunning?: boolean; isErrored?: boolean; isInterrupted?: boolean }
  output: unknown
  viewport?: { columns: number; rows: number } | undefined
}

export async function mountRead($: Engine, on: Parameters<TestBody>[1], mounted: Mounted) {
  on('ui.render', { component: 'ToolUse' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text key="engine-row">engine row</Text>
  })

  return $.ui.mount({
    plugin: 'image-render',
    surface: mounted.surface ?? 'terminal',
    component: 'ToolUse',
    props: {
      tool_use_id: 'toolu_9',
      tool: mounted.tool ?? 'Read',
      input: mounted.input ?? { file_path: '/repo/shot.png' },
      isRunning: false,
      isErrored: false,
      isInterrupted: false,
      ...mounted.state,
      output: mounted.output,
    },
    ...('viewport' in mounted ? { viewport: mounted.viewport } : { viewport: VIEWPORT }),
  } as never)
}

export const imageOutput = (base64: string, type = 'image/png') => ({ type: 'image', file: { base64, type, originalSize: 1 } })

export const ran = (exitCode: number, stdout = '') => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

export const sizeLines = (width: number | string, height: number | string) => `/repo/photo.jpg\n  pixelWidth: ${width}\n  pixelHeight: ${height}\n`

export type Answer = 'ok' | number | Error

export type HostAnswers = {
  tmp?: string
  env?: Error
  session?: Error
  size?: string | Answer
  sips?: Answer
  magick?: Answer
  printed?: string
  hold?: Promise<void>
  scratch?: string | Error
  removal?: Error
  write?: Error
  vars?: Record<string, string | Error>
  stat?: Record<string, string | null | Error>
  files?: Record<string, string | Error>
}

export function runAnswer(given: Answer | undefined, stdout = '') {
  if (given instanceof Error) throw given

  return ran(given === undefined || given === 'ok' ? 0 : given, stdout)
}

/** Answers every run: the sips size query, the converter by its executable, `rm` as `removal` says. A failing `sips` fails its size query too. */
export function runnerOf(answers: HostAnswers, argv: readonly string[]) {
  if (argv[0] === 'rm') return runAnswer(answers.removal ?? 'ok')
  if (argv[0] === '/usr/bin/sips' && argv[1] === '-g') {
    if (typeof answers.size === 'string') return runAnswer('ok', answers.size)
    if (answers.size !== undefined) return runAnswer(answers.size)
    if (answers.sips !== undefined && answers.sips !== 'ok') return runAnswer(answers.sips)

    return runAnswer('ok', sizeLines(1600, 900))
  }

  if (argv.includes('-print')) return runAnswer(answers.magick, answers.printed ?? '8 8')

  return runAnswer(argv[0] === '/usr/bin/sips' ? answers.sips : answers.magick)
}

/** Stubs `env.get` and `fs.stat`; answers the paths asked of `fs.stat` in the list it returns. */
export function answerEnvironment(on: Parameters<TestBody>[1], answers: HostAnswers) {
  const stats: string[] = []
  on('env.get', (_, { name }) => {
    if (answers.env !== undefined) throw answers.env
    const given = answers.vars?.[name]
    if (given instanceof Error) throw given

    return { value: name === 'TMPDIR' ? answers.tmp : given }
  })
  on('fs.stat', (_, { path, resolve }) => {
    stats.push(path)
    const given = answers.stat?.[path]
    if (given === undefined || given instanceof Error) throw given ?? new Error('ENOENT: ' + path)
    expect(resolve).toBe(true)

    return { value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false, ...(given === null ? {} : { realPath: given }) } }
  })

  return stats
}

export const HEADERS: Readonly<Record<string, number[]>> = {
  jpg: [0xff, 0xd8, 0xff, 0xe0],
  jpeg: [0xff, 0xd8, 0xff, 0xe0],
  gif: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
  webp: [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
}

/** The leading bytes a file named like `path` starts with, so a header read finds the format its extension says. */
export function headerByExtension(path: string): string | undefined {
  const bytes = HEADERS[/\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? '']

  return bytes === undefined ? undefined : base64Of(new Uint8Array(bytes))
}

/** The bytes a read of `path` answers: a file given for it, else a header read's leading bytes by extension, else the scratch. */
export function readAnswer(answers: HostAnswers, path: string, length: number | undefined): string {
  const file = answers.files?.[path]
  if (file instanceof Error) throw file
  if (file !== undefined) return file
  const header = length === undefined ? undefined : headerByExtension(path)
  if (header !== undefined) return header
  if (answers.scratch instanceof Error) throw answers.scratch

  return answers.scratch ?? pngBase64(1600, 400)
}

/** Stubs the host: converters answer as told, `fs.read` answers the scratch, every run, write and read is recorded. */
export function answerHost(on: Parameters<TestBody>[1], answers: HostAnswers = {}) {
  const runs: string[][] = []
  const reads: string[] = []
  const writes: string[] = []
  const limits: Array<number | undefined> = []
  const stats = answerEnvironment(on, answers)
  on('session.id', () => {
    if (answers.session !== undefined) throw answers.session

    return { value: 'sess/1' }
  })
  on('fs.write', (_, { path }) => {
    if (answers.write !== undefined) throw answers.write
    writes.push(path)

    return { value: undefined }
  })
  on('fs.read', (_, { path, length }) => {
    reads.push(path)

    return { value: { base64: readAnswer(answers, path, length) } }
  })
  on('process.run', (_, { argv, init }) => {
    runs.push([...argv])
    if (argv[0] !== 'rm') limits.push(init?.timeoutMs)

    if (answers.hold !== undefined && argv.includes('-print')) return answers.hold.then(() => runnerOf(answers, argv))

    return runnerOf(answers, argv)
  })

  return Object.assign(runs, { reads, writes, limits, stats })
}

export const converterRuns = (runs: string[][]) => runs.filter(argv => argv[0] !== 'rm')
export const removals = (runs: string[][]) => runs.filter(argv => argv[0] === 'rm')
