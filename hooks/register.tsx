import type { FsBytes, FsReadBytesOptions, FsReadOptions, FsReadTextOptions, Register, StoreCondition, StoreSetResult } from 'claude-code'

import { convertedPng } from './convert'
import { callId, Gallery, galleryKey } from './gallery'
import type { Picture } from './gallery'
import { isMcpTool, mcpPictures } from './mcp'
import { parsePng } from './png'
import type { SavedHost } from './saved'
import { openZoom, registerZoom, Viewer } from './zoom'

// The ToolUse row is indented under its marker.
const TOOL_INDENT = 7

// A fixed width keeps the transcript readable: a full-width picture dwarfs the text around it.
const IMAGE_WIDTH = 60

type Finishable = { isRunning: boolean; isErrored: boolean; isInterrupted?: boolean }

type Call = { id: string; tool_use_id?: string; tool: string; input: unknown; output?: unknown }

const isFinished = (call: Finishable) => !call.isRunning && !call.isErrored && call.isInterrupted !== true

export const register: Register = on => {
  const gallery = new Gallery()
  const viewer = new Viewer(gallery)
  const held = new Map<string, Promise<Picture[]>>()
  registerZoom(on, viewer)

  on('ui.render', async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    let source: Call[]
    if (e.component === 'ToolUse') source = isFinished(e.props) ? [{ ...e.props, id: callId(e.props.tool_use_id, e.requestId, 0) }] : []
    else if (e.component === 'ToolGroup' && !e.props.isExpanded) {
      source = e.props.calls.flatMap((call, position) => (isFinished(call) ? [{ ...call, id: callId(call.tool_use_id, e.requestId, position) }] : []))
    } else return next(e)

    const ui = $.ui.resolve(e)
    if (!('Image' in ui)) return next(e)
    const pictures: Array<Picture & { key: string }> = []
    for (const call of source) {
      const drawn = await heldPictures($, held, call)
      drawn.forEach((picture, index) => pictures.push({ ...picture, key: galleryKey(call.id, index) }))
    }
    if (pictures.length === 0) return next(e)
    for (const { key, ...picture } of pictures) gallery.remember(key, picture)

    const { Box, Button, Image } = ui
    const width = Math.min(IMAGE_WIDTH, (e.viewport?.columns ?? 100) - TOOL_INDENT)

    return (
      <Box flexDirection="column">
        {await next(e)}
        {pictures.map(({ png, key }, index) => {
          const { columns, rows } = fitImage(png, width, e.viewport?.rows ?? 40)

          return (
            <Box key={String(index)} flexDirection="column" marginLeft={5} marginTop={1}>
              <Image source={{ png: png.base64 }} columns={columns} rows={rows} alt={png.name} />
              <Button key={`zoom-${index}`} plain dimColor onPress={() => openZoom($, viewer, key, e.viewport)}>
                ⤢ zoom
              </Button>
            </Box>
          )
        })}
      </Box>
    )
  })
}

/**
 * The pictures of a finished call, worked out the first time any row draws it and reused by every later draw: a finished call's answer, once it carries a picture, never changes.
 * A call with no `tool_use_id` has nothing to be held under and is worked out on each draw.
 * Only an answer with at least one picture is held: the first draw that sees a call finished may find no picture to draw yet, and holding that empty answer would hide the picture for good. A call with no drawable picture, and one whose picture the core refuses, is worked out again on each draw.
 * A render that meets an answer still being worked out waits for it and reuses it only when it carries a picture; an empty one was worked out from another row's output, so this render works its own call out.
 * A host call that fails while the call is worked out is caught below this hook and looks like "no picture", so an answer is held only when no host call failed.
 */
async function heldPictures($: SavedHost, held: Map<string, Promise<Picture[]>>, call: Call): Promise<Picture[]> {
  const key = call.tool_use_id
  if (key === undefined || key === '') return drawablePictures($, call)
  const known = held.get(key)
  if (known !== undefined) {
    const reused = await known.catch((): Picture[] => [])
    if (reused.length > 0) return reused
  }
  const watch = watchedHost($)
  const drawn = drawablePictures(watch.host, call)
  held.set(key, drawn)
  const release = () => {
    if (held.get(key) === drawn) held.delete(key)
  }
  drawn.then(pictures => {
    if (pictures.length === 0 || watch.failed()) release()
  }, release)

  return drawn
}

/**
 * A host that forwards every call to `$` and notes whether any of them threw or rejected, passing the failure on unchanged.
 * `$.wasm.compile` loads a file only from a literal path at its own call site, and the picture path compiles only the core, so `compile` always names `./core.wasm`.
 */
function watchedHost($: SavedHost): { host: SavedHost; failed: () => boolean } {
  let failed = false
  const track = <Result,>(run: () => Result): Result => {
    try {
      const result = run()
      if (result instanceof Promise) result.catch(() => (failed = true))

      return result
    } catch (error) {
      failed = true
      throw error
    }
  }
  function read(path: string): Promise<string>
  function read(path: string, options: FsReadBytesOptions): Promise<FsBytes>
  function read(path: string, options: FsReadTextOptions): Promise<string>
  function read(path: string, options: FsReadOptions): Promise<string | FsBytes>
  function read(path: string, options?: FsReadOptions): Promise<string | FsBytes> {
    return track(() => (options === undefined ? $.fs.read(path) : $.fs.read(path, options)))
  }
  function write(path: string, data: string | FsBytes): Promise<void>
  function write(path: string, data: string | FsBytes, options: StoreCondition): Promise<StoreSetResult>
  function write(path: string, data: string | FsBytes, options?: StoreCondition): Promise<void | StoreSetResult> {
    return track(() => (options === undefined ? $.fs.write(path, data) : $.fs.write(path, data, options)))
  }
  const host: SavedHost = {
    env: { get: name => track(() => envValue($, name)) },
    fs: { read, write, stat: (path, options) => track(() => $.fs.stat(path, options)) },
    process: { run: (argv, init) => track(() => $.process.run(argv, init)) },
    session: { id: () => track(() => $.session.id()) },
    wasm: { compile: () => track(() => $.wasm.compile('./core.wasm')) },
  }

  return { host, failed: () => failed }
}

/** The value of an environment variable the picture path reads; `$.env.get` takes a literal name, so each is spelled out, and any other name is refused. */
function envValue($: SavedHost, name: string): Promise<string | undefined> {
  if (name === 'TMPDIR') return $.env.get('TMPDIR')
  if (name === 'CLAUDE_CONFIG_DIR') return $.env.get('CLAUDE_CONFIG_DIR')
  if (name === 'HOME') return $.env.get('HOME')

  return Promise.reject(new Error('the picture path does not read the variable ' + name))
}


/** The pictures a finished row draws: a Read's one image, converted when it is not a PNG or is over the size limit, or an MCP call's PNG blocks and saved pictures. */
async function drawablePictures($: SavedHost, props: { tool: string; input: unknown; output?: unknown }): Promise<Picture[]> {
  if (isMcpTool(props.tool)) return (await mcpPictures($, props.output, props.tool)).map(png => ({ png }))
  if (props.tool !== 'Read') return []
  const png = parsePng(props.output, props.input) ?? (await convertedPng($, props.output, props.input))

  return png === undefined ? [] : [{ png, path: readPath(props.input) }]
}

function readPath(input: unknown): string | undefined {
  const path = typeof input === 'object' && input !== null && 'file_path' in input ? input.file_path : undefined

  return typeof path === 'string' && path.startsWith('/') ? path : undefined
}

/** Fills the width it is given, shrinking to the terminal height; a cell is about twice as tall as it is wide. */
function fitImage(png: { width: number; height: number }, width: number, viewportRows: number): { columns: number; rows: number } {
  const cap = Math.min(255, Math.max(3, viewportRows - 8))
  const columns = Math.min(255, Math.max(1, width))
  const rows = Math.max(1, Math.round((columns * png.height) / png.width / 2))
  if (rows <= cap) return { columns, rows }

  return { columns: Math.min(columns, Math.max(1, Math.round((cap * 2 * png.width) / png.height))), rows: cap }
}
