// Drives the built core (hooks/core.wasm) the way hooks/core.ts does, one instance per call, with pictures at and one step past
// the largest size its limits admit: every call must return a status and leave the module's memory within its 512 MiB maximum.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MIB = 1024 * 1024
const MEMORY_MAXIMUM = 512 * MIB
const MAX_ALLOC = 94 * MIB
const LONGEST = 1024
const OVER_LIMITS = 2
const SEGMENT_PAYLOAD = 65533
const METADATA_CAP = 8 * MIB
const MAGICK_TIMEOUT_MS = 300000

/** Writes one line of the check's report to stdout. */
const report = line => process.stdout.write(`${line}\n`)

/** The core's module, compiled once; every call instantiates it afresh. */
const compiled = WebAssembly.compile(readFileSync(new URL('../../hooks/core.wasm', import.meta.url)))

/** APP1 (extended XMP) or APP2 (ICC profile) segments carrying `total` payload bytes in all, each shaped as the decoder reads it. */
function appSegments(marker, total) {
  const prefix = marker === 0xe2 ? [...Buffer.from('ICC_PROFILE\0'), 1, 1] : [...Buffer.from('http://ns.adobe.com/xmp/extension/\0'), ...new Array(40).fill(0)]
  const segments = []
  for (let left = total; left > 0; left -= SEGMENT_PAYLOAD) {
    const size = Math.min(left, SEGMENT_PAYLOAD)
    const payload = new Array(size).fill(0)
    if (size >= prefix.length) payload.splice(0, prefix.length, ...prefix)
    segments.push(0xff, marker, (size + 2) >> 8, (size + 2) & 0xff, ...payload)
  }

  return segments
}

/**
 * A JPEG whose header declares `width` x `height` with `components` colour components sampled 4:4:4, whose scans hold no data.
 * `progressive` gives one progressive scan; otherwise each component has a sequential scan of its own, which keeps the coefficients of all of them.
 * `segments` are the bytes of application segments placed right after the start-of-image marker.
 */
function jpegHeader(progressive, width, height, components, segments = []) {
  const bytes = [0xff, 0xd8, ...segments, 0xff, 0xdb, 0x00, 0x43, 0x00, ...new Array(64).fill(1)]
  bytes.push(0xff, progressive ? 0xc2 : 0xc0, 0x00, 8 + 3 * components, 8, height >> 8, height & 0xff, width >> 8, width & 0xff, components)
  for (let id = 1; id <= components; id += 1) bytes.push(id, 0x11, 0)
  for (const tableClass of [0x00, 0x10]) bytes.push(0xff, 0xc4, 0x00, 0x15, tableClass, 1, 1, ...new Array(14).fill(0), 0, 2)
  const scans = progressive ? [Array.from({ length: components }, (_, index) => index + 1)] : Array.from({ length: components }, (_, index) => [index + 1])
  for (const scan of scans) {
    bytes.push(0xff, 0xda, 0x00, 6 + 2 * scan.length, scan.length, ...scan.flatMap(id => [id, 0]), ...(progressive ? [0, 0, 1] : [0, 63, 0]))
  }
  bytes.push(0xff, 0xd9)

  return Uint8Array.from(bytes)
}

/** The status the core returns for `bytes` in a fresh instance, and the memory the instance ended with; a trap throws. */
async function convertOnce(bytes) {
  const { exports } = await WebAssembly.instantiate(await compiled, {})
  const pointer = exports.buffer(bytes.length)
  new Uint8Array(exports.memory.buffer, pointer, bytes.length).set(bytes)
  const status = exports.png(pointer, bytes.length, LONGEST)

  return { status, memory: exports.memory.buffer.byteLength }
}

/** Records a failure line unless the call returned `expected` (any status when none is given) and stayed within the memory maximum. */
async function check(label, bytes, expected, failures) {
  try {
    const { status, memory } = await convertOnce(bytes)
    const fine = (expected === undefined || status === expected) && memory <= MEMORY_MAXIMUM
    report(`${fine ? 'ok  ' : 'FAIL'} ${label}: status ${status}, memory ${(memory / MIB).toFixed(0)} MiB`)
    if (!fine) failures.push(label)
  } catch (error) {
    report(`FAIL ${label}: trapped (${error})`)
    failures.push(label)
  }
}

/** The pictures the review found to trap, made with magick under `directory`; false when magick is not on the PATH. */
function reviewPictures(directory) {
  try {
    execFileSync('magick', ['-version'], { stdio: 'ignore', timeout: MAGICK_TIMEOUT_MS })
  } catch {
    return false
  }
  const cmyk = join(directory, 'cmyk.jpg')
  const rgb = join(directory, 'rgb.jpg')
  const common = ['-interlace', 'Plane', '-sampling-factor', '1x1']
  const noise6688 = ['-size', '6688x6688', 'xc:', '+noise', 'Random', '+noise', 'Random']
  execFileSync('magick', [...noise6688, '-colorspace', 'CMYK', ...common, '-quality', '60', cmyk], { stdio: 'ignore', timeout: MAGICK_TIMEOUT_MS })
  execFileSync('magick', [...noise6688, '-type', 'TrueColor', ...common, '-quality', '87', rgb], { stdio: 'ignore', timeout: MAGICK_TIMEOUT_MS })

  return { cmyk, rgb }
}

/** A real 5731x5731 CMYK progressive 4:4:4 noise JPEG of about 60 MiB, the heaviest picture the limits admit, made with magick at `path`. */
function admittedCmyk(path) {
  const noise = ['-size', '5731x5731', 'xc:', '+noise', 'Random', '+noise', 'Random']
  execFileSync('magick', [...noise, '-colorspace', 'CMYK', '-interlace', 'Plane', '-sampling-factor', '1x1', '-quality', '83', path], { stdio: 'ignore', timeout: MAGICK_TIMEOUT_MS })
}

/** The cases that carry APP1 and APP2 segments past, and just under, the metadata cap at the largest admitted side. */
async function checkMetadata(failures) {
  for (const [name, marker] of [['ICC', 0xe2], ['extended XMP', 0xe1]]) {
    for (const components of [1, 3, 4]) {
      const admitted = Math.floor(Math.sqrt(MAX_ALLOC / (components === 1 ? 1 : 3)))
      const kind = `progressive ${components}-component ${admitted}x${admitted} with`
      await check(`${kind} 1000 ${name} segments`, jpegHeader(true, admitted, admitted, components, appSegments(marker, 1000 * SEGMENT_PAYLOAD)), OVER_LIMITS, failures)
      await check(`${kind} ${name} segments just under the cap`, jpegHeader(true, admitted, admitted, components, appSegments(marker, METADATA_CAP - 1024)), undefined, failures)
    }
  }
}

async function main() {
  const failures = []
  for (const progressive of [true, false]) {
    for (const components of [1, 3, 4]) {
      const bytesPerPixel = components === 1 ? 1 : 3
      const admitted = Math.floor(Math.sqrt(MAX_ALLOC / bytesPerPixel))
      const kind = `${progressive ? 'progressive' : 'scan-per-component'} ${components}-component`
      await check(`${kind} ${admitted}x${admitted} (the largest admitted)`, jpegHeader(progressive, admitted, admitted, components), undefined, failures)
      await check(`${kind} ${admitted + 1}x${admitted + 1} (one step over)`, jpegHeader(progressive, admitted + 1, admitted + 1, components), OVER_LIMITS, failures)
    }
  }

  await checkMetadata(failures)

  const directory = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'core-boundary-'))
  try {
    const pictures = reviewPictures(directory)
    if (pictures === false) {
      report('skipped the 6688x6688 CMYK and RGB noise JPEGs and the 5731x5731 CMYK noise JPEG: magick is not on the PATH')
    } else {
      const admitted = join(directory, 'admitted.jpg')
      admittedCmyk(admitted)
      await check(`5731x5731 CMYK noise progressive 4:4:4 JPEG of ${(statSync(admitted).size / MIB).toFixed(1)} MiB`, readFileSync(admitted), 0, failures)
      for (const [label, path] of [['6688x6688 CMYK noise progressive 4:4:4 JPEG', pictures.cmyk], ['6688x6688 RGB noise progressive 4:4:4 JPEG', pictures.rgb]]) {
        const bytes = readFileSync(path)
        await check(`${label} of ${(statSync(path).size / MIB).toFixed(1)} MiB`, bytes, OVER_LIMITS, failures)
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }

  return failures
}

let code = 1
try {
  const failures = await main()
  code = failures.length === 0 ? 0 : 1
  if (failures.length > 0) report(`failed: ${failures.join('; ')}`)
} catch (error) {
  report(`failed: ${error}`)
} finally {
  report(`EXIT:${code}`)
  process.exitCode = code
}
