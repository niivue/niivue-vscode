import { signal } from '@preact/signals'
import { cleanup, render, waitFor } from '@testing-library/preact'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AppProps, SelectionMode } from '../components/AppProps'
import { Container } from '../components/Container'
import { defaultSettings } from '../settings'

vi.mock('../components/NiiVueCanvas', () => ({ NiiVueCanvas: () => null }))
vi.mock('@niivue/niivue', () => ({
  __esModule: true,
  default: class {},
  SLICE_TYPE: { AXIAL: 0, CORONAL: 1, SAGITTAL: 2, MULTIPLANAR: 3, RENDER: 4 },
  DRAG_MODE: { crosshair: 8 },
}))

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// xyzt_units: spatial code in the low three bits, plus 8 for seconds.
it.each([
  ['a TIFF volume', [{ name: 'a', hdr: { dims: [3, 9, 9, 9, 1], pixDims: [1, 1, 1, 1], xyzt_units: 11 } }], 'µm'],
  ['a NIfTI volume', [{ name: 'a', hdr: { dims: [3, 9, 9, 9, 1], pixDims: [1, 1, 1, 1], xyzt_units: 10 } }], 'mm'],
  ['a surface', [], 'mm'],
])('labels the position in %s', async (_, volumes, unit) => {
  const events = new EventTarget()
  const nv = {
    key: 1,
    volumes,
    meshes: [],
    loadError: '',
    isLoaded: true,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    broadcastTo: vi.fn(),
    destroy: vi.fn(),
  }
  const props = {
    nvArray: signal([nv]),
    selection: signal<number[]>([]),
    selectionMode: signal(SelectionMode.NONE),
    hideUI: signal(3),
    sliceType: signal(3),
    location: signal(''),
    settings: signal(defaultSettings),
    syncedIndices: signal(new Set<number>()),
  } as unknown as AppProps
  render(<Container {...props} />)

  const detail = { values: [], vox: [55, 32, 25], mm: [798.93, 0, 1120] }
  await waitFor(() => {
    events.dispatchEvent(new CustomEvent('locationChange', { detail }))
    expect(props.location.value).toBe(`798.93 x 0.00 x 1120.00 ${unit}`)
  })
})
