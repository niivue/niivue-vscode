import { signal } from '@preact/signals'
import { cleanup, render, waitFor } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../dicom', () => ({ dicomToNifti: vi.fn() }))
vi.mock('@niivue/minc-loader', () => ({ mnc2nii: vi.fn() }))

vi.mock('@niivue/niivue', () => {
  class NiiVueGPU extends EventTarget {
    canvas: HTMLCanvasElement | null = null
    volumes: unknown[] = []
    meshes: unknown[] = []
    signals: unknown[] = []
    graph = {}
    sliceType = 3
    showRender = 2
    crosshairWidth: number
    isRadiological = false
    isColorbarVisible = false
    volumeIsNearestInterpolation = false
    constructor(options: { crosshairWidth?: number }) {
      super()
      this.crosshairWidth = options.crosshairWidth ?? 2
    }
    attachToCanvas = vi.fn(async (canvas: HTMLCanvasElement) => {
      this.canvas = canvas
    })
    // Tests replace it by what their document contains.
    loadDocument = vi.fn(async () => {})
    drawScene = vi.fn()
    createOnLocationChange = vi.fn()
  }
  return {
    __esModule: true,
    default: NiiVueGPU,
    SLICE_TYPE: { AXIAL: 0, CORONAL: 1, SAGITTAL: 2, MULTIPLANAR: 3, RENDER: 4 },
    SHOW_RENDER: { NEVER: 0, ALWAYS: 1, AUTO: 2 },
    DRAG_MODE: { none: 0, contrast: 1, pan: 3, crosshair: 8 },
  }
})

import { SelectionMode } from '../components/AppProps'
import { Menu } from '../components/Menu'
import { NiiVueCanvas } from '../components/NiiVueCanvas'
import { initCanvas } from '../events'
import { openDocument } from '../loading'
import { defaultSettings } from '../settings'

/** The menu and one canvas per instance, which share the app's signals. */
function mountApp(settings = {}) {
  const props = {
    nvArray: signal<any[]>([]),
    selection: signal<number[]>([]),
    selectionMode: signal(SelectionMode.NONE),
    hideUI: signal(3),
    sliceType: signal(3),
    location: signal(''),
    settings: signal({ ...defaultSettings, ...settings }),
    syncedIndices: signal(new Set<number>()),
  }
  const Tiles = () => (
    <>
      {props.nvArray.value.map((nv) => (
        <NiiVueCanvas key={nv.key} nv={nv} width={9} height={9} {...props} />
      ))}
    </>
  )
  render(
    <>
      <Menu {...props} />
      <Tiles />
    </>,
  )
  return props
}

type App = ReturnType<typeof mountApp>

function openTile(app: App, content: Record<string, unknown>) {
  initCanvas(app as any)
  const nv = app.nvArray.value[app.nvArray.value.length - 1]
  nv.onVolumeUpdated = vi.fn()
  nv.loadDocument = vi.fn(async () => {
    Object.assign(nv, { volumes: [{}] }, content)
  })
  openDocument(nv, { name: 'scene.nvd', data: new Uint8Array([1]).buffer }, app as any)
  app.nvArray.value = [...app.nvArray.value]
  return nv
}

async function openScene(app: App, content: Record<string, unknown>) {
  const nv = openTile(app, content)
  await waitFor(() => expect(nv.isLoaded).toBe(true))
  await new Promise((resolve) => setTimeout(resolve, 20)) // the effects that follow a load
  return nv
}

describe('a scene document keeps its view and settings', () => {
  afterEach(cleanup)

  it.each([
    ['the view', { sliceType: 0 }],
    ['nearest interpolation', { volumeIsNearestInterpolation: true }],
    ['a hidden crosshair', { crosshairWidth: 0 }],
    ['a wide crosshair', { crosshairWidth: 3 }],
    ['the radiological convention', { isRadiological: true }],
    ['the colorbar', { isColorbarVisible: true }],
    ['a hidden 3D tile', { showRender: 0 }],
  ])('%s', async (_, saved) => {
    const app = mountApp()
    const nv = await openScene(app, saved)

    expect(nv).toMatchObject(saved)
    app.nvArray.value = [...app.nvArray.value] // as after any later change
    expect(nv).toMatchObject(saved)
  })

  it("replaces the app's settings, also by what NiiVue leaves out as its default", async () => {
    const app = mountApp({ interpolation: false, radiologicalConvention: true, colorbar: true })
    app.sliceType.value = 0
    // loadDocument has set every value that the file omits to its default.
    const nv = await openScene(app, {
      crosshairWidth: 2,
      isRadiological: false,
      isColorbarVisible: false,
      volumeIsNearestInterpolation: false,
      sliceType: 3,
    })

    expect(nv).toMatchObject({ crosshairWidth: 2, isRadiological: false, sliceType: 3 })
    expect(app.sliceType.value).toBe(3)
    expect(app.settings.value).toMatchObject({
      showCrosshairs: true,
      interpolation: true,
      radiologicalConvention: false,
      colorbar: false,
    })
  })

  it.each([
    ['leaves Multiplanar, which shows surfaces alone as a render', 3, 3],
    ['leaves the render', 4, 4],
    ['replaces a slice', 0, 4],
  ])('a render of surfaces alone %s', async (_, before, after) => {
    const app = mountApp()
    app.sliceType.value = before
    const nv = await openScene(app, { volumes: [], meshes: [{ layers: [] }], sliceType: 4 })

    expect(nv.sliceType).toBe(4)
    expect(app.sliceType.value).toBe(after)
  })

  it('is not overwritten by another image that finishes while it loads', async () => {
    const app = mountApp()
    let finish = () => {}
    const nv = openTile(app, {})
    nv.loadDocument = vi.fn(async () => {
      Object.assign(nv, { volumes: [{}], isRadiological: true })
      await new Promise<void>((resolve) => (finish = resolve))
    })
    await waitFor(() => expect(nv.isRadiological).toBe(true))
    app.nvArray.value = [...app.nvArray.value]
    finish()

    await waitFor(() => expect(nv.isLoaded).toBe(true))
    expect(nv.isRadiological).toBe(true)
    expect(app.settings.value.radiologicalConvention).toBe(true)
  })

  it('lets the menu change its settings afterwards', async () => {
    const app = mountApp()
    const nv = await openScene(app, { crosshairWidth: 3, isRadiological: true, showRender: 0 })
    const press = (key: string) =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))

    app.settings.value = { ...app.settings.value, radiologicalConvention: false }
    await waitFor(() => expect(nv.isRadiological).toBe(false))
    expect(nv.crosshairWidth).toBe(3)
    app.settings.value = { ...app.settings.value, showCrosshairs: false }
    await waitFor(() => expect(nv.crosshairWidth).toBe(0))
    app.settings.value = { ...app.settings.value, showCrosshairs: true }
    await waitFor(() => expect(nv.crosshairWidth).toBe(1))
    press('5') // Multiplanar + Render
    expect(nv.showRender).toBe(2)
  })
})

describe('settings set on a loaded instance', () => {
  afterEach(cleanup)

  it.each([
    ['sliceType', 0],
    ['volumeIsNearestInterpolation', true],
    ['crosshairWidth', 0],
    ['crosshairWidth', 4],
    ['isRadiological', true],
    ['isColorbarVisible', true],
  ])('%s = %s stays and reaches the other tiles', async (property, value) => {
    const app = mountApp()
    const nv = await openScene(app, { crosshairWidth: 1 })
    const other = await openScene(app, { crosshairWidth: 1 })

    nv[property] = value
    nv.dispatchEvent(new CustomEvent('change', { detail: { property, value } }))
    app.nvArray.value = [...app.nvArray.value]

    await waitFor(() => expect(other[property]).toBe(value === 4 ? 1 : value))
    expect(nv[property]).toBe(value)
  })

  it('show surfaces alone as a render also when set to Multiplanar', async () => {
    const app = mountApp()
    const nv = await openScene(app, { volumes: [], meshes: [{ layers: [] }], sliceType: 4 })

    nv.sliceType = 3
    nv.dispatchEvent(new CustomEvent('change', { detail: { property: 'sliceType', value: 3 } }))

    expect(nv.sliceType).toBe(4)
    expect(app.sliceType.value).toBe(3)
  })

  it('do not undo settings that the host changes together', async () => {
    const app = mountApp()
    const nv = await openScene(app, { crosshairWidth: 1 })
    // As NiiVue does, report every write.
    for (const property of [
      'volumeIsNearestInterpolation',
      'isRadiological',
      'isColorbarVisible',
    ]) {
      let value = nv[property]
      Object.defineProperty(nv, property, {
        get: () => value,
        set: (next) => {
          value = next
          nv.dispatchEvent(new CustomEvent('change', { detail: { property, value } }))
        },
      })
    }
    const changed = { interpolation: false, radiologicalConvention: true, colorbar: true }
    app.settings.value = { ...app.settings.value, ...changed }

    await waitFor(() => expect(nv.isColorbarVisible).toBe(true))
    expect(app.settings.value).toMatchObject(changed)
    expect(nv).toMatchObject({ volumeIsNearestInterpolation: true, isRadiological: true })
  })
})

it('a new image has a crosshair of width 1', () => {
  const app = mountApp()
  initCanvas(app as any)
  expect(app.nvArray.value[0].crosshairWidth).toBe(1)
})
