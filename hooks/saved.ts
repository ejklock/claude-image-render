import type { Hook } from 'claude-code'

import { convertedBytes, readFileBytes } from './convert'
import type { ConvertHost } from './convert'
import { toBase64 } from './core'
import { isOversizePng, readPng } from './png'
import type { Png } from './png'

type FullHost = Parameters<Hook<'ui.render'>>[0]

/** The host calls that reading a saved picture makes. */
export type SavedHost = ConvertHost & { fs: Pick<FullHost['fs'], 'stat'> }

const SAVED_LINE = /^\[Image: source: (.+)\]$/
const CONVERTED_FORMATS: Readonly<Record<string, string>> = { jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp' }

/** The paths that `[Image: source: <path>]` lines of `text` name, in order. */
export function savedPaths(text: string): string[] {
  const paths: string[] = []
  for (const line of text.split('\n')) {
    const path = SAVED_LINE.exec(line)?.[1]
    if (path !== undefined) paths.push(path)
  }

  return paths
}

/**
 * The picture saved at `path`, when it lies in Claude Code's own `tool-results` folders; nothing otherwise, and the file is then never read.
 * The extension picks the format: a PNG is drawn as it is, unless it is over the size limit, where the core shrinks it; the others are converted by the core.
 */
export async function savedPng(host: SavedHost, path: string): Promise<Png | undefined> {
  const extension = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase()
  const format = extension === undefined ? undefined : CONVERTED_FORMATS[extension]
  if (extension !== 'png' && format === undefined) return undefined
  try {
    const saved = await insidePath(host, path)
    if (saved === undefined) return undefined
    const bytes = await readFileBytes(host, saved.real, saved.size)
    if (bytes === undefined) return undefined
    const name = saved.real.slice(saved.real.lastIndexOf('/') + 1)
    if (format === undefined) {
      const base64 = toBase64(bytes)
      if (!isOversizePng(base64)) return readPng(base64, name)
    }

    return await convertedBytes(host, bytes, name)
  } catch {
    return undefined
  }
}

/** Where `path` lands and how large the file is, when that is a file in `<config dir>/projects/<project>/<session>/tool-results/`; both are resolved by the host, so a link out of the folder is refused. */
async function insidePath(host: SavedHost, path: string): Promise<{ real: string; size: number } | undefined> {
  const segments = path.split('/').slice(1)
  if (!path.startsWith('/') || segments.some(part => part === '' || part === '.' || part === '..')) return undefined
  const root = await configRoot(host)
  if (root === undefined) return undefined
  const rootReal = (await host.fs.stat(root, { resolve: true })).realPath?.replace(/\/+$/, '')
  if (rootReal === undefined) return undefined
  const { realPath: real, size } = await host.fs.stat(path, { resolve: true })
  if (real === undefined || !real.startsWith(rootReal + '/')) return undefined

  return isToolResult(real.slice(rootReal.length + 1)) ? { real, size } : undefined
}

/** True for `projects/<project>/<session>/tool-results/<file>`, with every part named. */
function isToolResult(relative: string): boolean {
  const [projects, project, session, folder, file, ...deeper] = relative.split('/')

  return projects === 'projects' && Boolean(project && session && file) && folder === 'tool-results' && deeper.length === 0
}

async function configRoot(host: SavedHost): Promise<string | undefined> {
  const config = await host.env.get('CLAUDE_CONFIG_DIR')
  if (config) return config.replace(/\/+$/, '')
  const home = await host.env.get('HOME')

  return home ? home.replace(/\/+$/, '') + '/.claude' : undefined
}
