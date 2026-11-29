import type { Register } from 'claude-code'

import { convertedPng } from './convert'
import { isMcpTool, mcpPictures } from './mcp'
import { parsePng } from './png'
import type { Png } from './png'
import type { SavedHost } from './saved'
import { openZoom, registerZoom } from './zoom'

// The ToolUse row is indented under its marker.
const TOOL_INDENT = 7

// A fixed width keeps the transcript readable: a full-width picture dwarfs the text around it.
const IMAGE_WIDTH = 60

type Finishable = { isRunning: boolean; isErrored: boolean; isInterrupted?: boolean }

const isFinished = (call: Finishable) => !call.isRunning && !call.isErrored && call.isInterrupted !== true

export const register: Register = on => {
  registerZoom(on)

  on('ui.render', async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    let source: Array<{ tool: string; input: unknown; output?: unknown }>
    if (e.component === 'ToolUse') source = isFinished(e.props) ? [e.props] : []
    else if (e.component === 'ToolGroup' && !e.props.isExpanded) source = e.props.calls.filter(isFinished)
    else return next(e)

    const ui = $.ui.resolve(e)
    if (!('Image' in ui)) return next(e)
    const pictures: Picture[] = []
    for (const call of source) pictures.push(...(await drawablePictures($, call)))
    if (pictures.length === 0) return next(e)

    const { Box, Button, Image } = ui
    const width = Math.min(IMAGE_WIDTH, (e.viewport?.columns ?? 100) - TOOL_INDENT)

    return (
      <Box flexDirection="column">
        {await next(e)}
        {pictures.map(({ png, path }, index) => {
          const { columns, rows } = fitImage(png, width, e.viewport?.rows ?? 40)

          return (
            <Box key={String(index)} flexDirection="column" marginLeft={5} marginTop={1}>
              <Image source={{ png: png.base64 }} columns={columns} rows={rows} alt={png.name} />
              <Button key={`zoom-${index}`} plain dimColor onPress={() => openZoom($, png, path)}>
                ⤢ zoom
              </Button>
            </Box>
          )
        })}
      </Box>
    )
  })
}

/** A drawn picture and, for a Read, the file it came from, which the zoom pane crops at full resolution. */
type Picture = { png: Png; path?: string | undefined }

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
