import type { Png } from './png'

/** A drawn picture and, for a Read, the file it came from, which the zoom pane crops at full resolution. */
export type Picture = { png: Png; path?: string | undefined }

/**
 * The key of the `index`th picture a call returns; the call's id keeps pictures of different calls apart, so drawing a call again, alone or in a group, names the same keys.
 *
 * @param {string} callId - The id of the tool call that returned the picture.
 * @param {number} index - The picture's place among the call's pictures, from 0.
 * @returns {string} The picture's key in a gallery.
 */
export function galleryKey(callId: string, index: number): string {
  return `${callId}:${index}`
}

/**
 * The id of a call of a row: the call's own `tool_use_id`, or, where an old host gave none, the row's id with the call's place in it.
 *
 * @param {string | undefined} toolUseId - The call's `tool_use_id`, absent on an old host.
 * @param {string} requestId - The id of the row the call is drawn under.
 * @param {number} position - The call's place among the row's calls, from 0, finished or not.
 * @returns {string} An id to pass to `galleryKey`.
 */
export function callId(toolUseId: string | undefined, requestId: string, position: number): string {
  return toolUseId === undefined || toolUseId === '' ? `${requestId}/${position}` : toolUseId
}

/** The pictures the mod drew, in the order it first drew them; a platform `Map` keeps that order. */
export class Gallery {
  private readonly pictures = new Map<string, Picture>()

  /** How many pictures the gallery holds. */
  get size(): number {
    return this.pictures.size
  }

  /**
   * Adds a picture at the end of the gallery; a key already held keeps its picture and its place.
   *
   * @param {string} key - The picture's key, from `galleryKey`.
   * @param {Picture} picture - The picture to hold.
   */
  remember(key: string, picture: Picture): void {
    if (!this.pictures.has(key)) this.pictures.set(key, picture)
  }

  /**
   * The picture held under `key`.
   *
   * @param {string} key - The picture's key.
   * @returns {Picture | undefined} The picture, or nothing when the gallery holds no such key.
   */
  get(key: string): Picture | undefined {
    return this.pictures.get(key)
  }

  /**
   * The place of a picture in the gallery.
   *
   * @param {string} key - The picture's key.
   * @returns {number | undefined} Its place counting from 1, or nothing when the gallery holds no such key.
   */
  position(key: string): number | undefined {
    const index = [...this.pictures.keys()].indexOf(key)

    return index < 0 ? undefined : index + 1
  }

  /**
   * The key `step` places away from `key`, wrapping past either end.
   *
   * @param {string} key - The picture to count from.
   * @param {number} step - Places to move; negative moves toward the first.
   * @returns {string | undefined} The key reached, or nothing when the gallery holds no such key.
   */
  neighbor(key: string, step: number): string | undefined {
    const keys = [...this.pictures.keys()]
    const index = keys.indexOf(key)

    return index < 0 ? undefined : keys[(((index + step) % keys.length) + keys.length) % keys.length]
  }
}
