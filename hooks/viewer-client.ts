import type { ClientModule, ClientPointerEvent } from 'claude-code'

/** A position in the Client's region, in cells with the fraction the terminal reports. */
type Cell = { x: number; y: number }

/**
 * What the Client posts for a left-button drag: which drag it is, where it began, and where the pointer is now. `end` says the drag stopped
 * without a release: the pointer moved with no button held, so the `up` was lost.
 */
export type DragMessage = { drag: number; type: 'down' | 'move' | 'up' | 'end'; from: Cell; to: Cell }

type State = { drag: number; from?: Cell }

/** The pointer's cell, sub-cell where the terminal reports pixels. */
const cellOf = (event: ClientPointerEvent): Cell => ({ x: event.fine?.x ?? event.x, y: event.fine?.y ?? event.y })

/**
 * The surface module laid over the zoom pane's picture: it holds the pointer from a left-button press until the release and reports
 * the drag as where it began and where the pointer is, so a message that is lost never loses where the drag began.
 * It draws nothing and takes no keys, so the pane's keys and the wheel reach the pane as before.
 *
 * @param {Record<string, never>} _props - Nothing: the region's size is the Client's own.
 * @param {ClientSurface<State>} surface - The instance's pointer, state, region and port.
 * @returns {RenderElement} An empty box as large as the region.
 */
const ViewerClient: ClientModule<Record<string, never>, State> = (_props, surface) => {
  if (surface.state === undefined) {
    surface.setState({ drag: 0 })
    surface.onPointer(event => {
      const state = surface.state ?? { drag: 0 }
      const to = cellOf(event)
      if (event.type === 'down' && event.button === 'left') {
        surface.setState({ drag: state.drag + 1, from: to })
        surface.post({ drag: state.drag + 1, type: 'down', from: to, to })

        return
      }
      if (state.from === undefined || (event.type !== 'move' && event.type !== 'up')) return
      const lost = event.type === 'move' && event.button === undefined
      surface.post({ drag: state.drag, type: lost ? 'end' : event.type, from: state.from, to })
      if (lost || event.type === 'up') surface.setState({ drag: state.drag })
    })
  }

  return surface.elements.Box({ width: surface.columns, height: surface.rows })
}

export default ViewerClient
