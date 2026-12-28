import { SLICE_TYPE } from '@niivue/niivue'
import { signal } from '@preact/signals'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppProps, SelectionMode } from '../components/AppProps'
import { Menu } from '../components/Menu'
import { activeMenu } from '../components/MenuElements'

// Mock canvas and NiiVue to avoid webgl context issues in jsdom.
// v1 surface: the package's default export is the NiiVueGPU class (events.ts does
// `import NiiVue from '@niivue/niivue'` and `extends NiiVue`), plus the DRAG_MODE
// and SLICE_TYPE value enums. NVImage/NVMesh are types-only now, so they are not
// re-exported. The instance methods the tests exercise live on the mock objects
// passed in via nvArray below. The class is declared inside the factory because
// vi.mock is hoisted above module top-level bindings.
vi.mock('@niivue/niivue', () => {
  class NiiVueGPU {
    constructor(_opts?: unknown) {}
    attachToCanvas = vi.fn()
    addEventListener = vi.fn()
    addVolume = vi.fn()
    addMesh = vi.fn()
    addMeshLayer = vi.fn()
    setVolume = vi.fn()
    setMeshLayerProperty = vi.fn()
    updateGLVolume = vi.fn()
    setFrame4D = vi.fn()
  }
  return {
    __esModule: true,
    default: NiiVueGPU,
    SLICE_TYPE: { AXIAL: 0, CORONAL: 1, SAGITTAL: 2, MULTIPLANAR: 3, RENDER: 4 },
    DRAG_MODE: { none: 0, contrast: 1, measurement: 2, pan: 3, slicer3D: 4, callbackOnly: 5, roiSelection: 6, angle: 7, crosshair: 8, windowing: 9 },
    SHOW_RENDER: { NEVER: 0, ALWAYS: 1, AUTO: 2 },
  }
})

describe('Menu', () => {
  it('cycles clip plane correctly', async () => {
    let currentClipPlane = [0, 0, 0, 0]
    
    const mockNiivue = {
      volumes: [],
      meshes: [],
      currentClipPlaneIndex: 0,
      scene: {
        clipPlaneDepthAziElev: [2, 0, 0]
      },
      opts: {
      },
      setClipPlane: vi.fn((newPlane) => {
        currentClipPlane = newPlane
        mockNiivue.scene.clipPlaneDepthAziElev = newPlane
      }),
      drawScene: vi.fn(),
      getRadiologicalConvention: vi.fn(() => false),
      setInterpolation: vi.fn(),
      setRadiologicalConvention: vi.fn(),
      setCrosshairWidth: vi.fn(),
      dragModes: { slicer3D: 1, contrast: 2 }
    }
    
    const mockProps = {
      nvArray: signal([mockNiivue]),
      selection: signal([0]),
      selectionMode: signal(SelectionMode.SINGLE),
      sliceType: signal(SLICE_TYPE.RENDER),
      hideUI: signal(3),
      settings: signal({
        interpolation: true,
        showCrosshairs: true,
        radiologicalConvention: false,
        colorbar: false,
        zoomDragMode: false,
        menuItems: { view: true, navigation: true }
      })
    }
    
    render(<Menu {...mockProps as unknown as AppProps} />)
    
    // Open the View menu
    const viewDropdown = screen.getByTestId('menu-item-dropdown-View')
    fireEvent.click(viewDropdown)
    
    // Find Cycle Clip Plane (3D)
    const cycleClipButton = await screen.findByText("Cycle Clip Plane (3D)")
    
    // Test initial -> index 1 -> [0, 270, 0]
    fireEvent.click(cycleClipButton)
    expect(mockNiivue.setClipPlane).toHaveBeenCalledWith([0, 270, 0])
  })
})

// Keyboard -> Menu WIRING. useKeyboardShortcuts.test.tsx proves each key calls
// the right handler; this proves <Menu>'s handlers map those keys to the correct
// concrete sliceType / hideUI VALUES (incl. the cycle math) - the value mapping
// the old keyboard e2e asserted, now covered here with no WebGL load.
afterEach(() => {
  cleanup()
  // The open menu is a module-level signal; don't leak it into the next test.
  activeMenu.value = null
})

function makeKbNv() {
  return {
    volumes: [],
    meshes: [],
    graph: { autoSizeMultiplanar: true },
    scene: { pan2Dxyzmm: [1, 1, 1, 1] },
    opts: {},
    updateGLVolume: vi.fn(),
    drawScene: vi.fn(),
    getRadiologicalConvention: vi.fn(() => false),
    setInterpolation: vi.fn(),
    setRadiologicalConvention: vi.fn(),
    setCrosshairWidth: vi.fn(),
    dragModes: { slicer3D: 1, contrast: 2 },
  }
}

function makeKbProps(over: Record<string, unknown> = {}) {
  return {
    nvArray: signal([makeKbNv()]),
    selection: signal([0]),
    selectionMode: signal(SelectionMode.SINGLE),
    sliceType: signal(SLICE_TYPE.MULTIPLANAR),
    hideUI: signal(3),
    settings: signal({
      interpolation: true,
      showCrosshairs: true,
      radiologicalConvention: false,
      colorbar: false,
      zoomDragMode: false,
      menuItems: { view: true, navigation: true },
    }),
    ...over,
  }
}

function pressKey(key: string) {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

describe('Menu keyboard wiring (key -> view / UI value)', () => {
  it('number keys select the matching slice type', () => {
    const props = makeKbProps()
    render(<Menu {...(props as unknown as AppProps)} />)

    pressKey('1')
    expect(props.sliceType.value).toBe(SLICE_TYPE.AXIAL)
    pressKey('3')
    expect(props.sliceType.value).toBe(SLICE_TYPE.CORONAL)
    pressKey('4')
    expect(props.sliceType.value).toBe(SLICE_TYPE.RENDER)
    pressKey('5')
    expect(props.sliceType.value).toBe(SLICE_TYPE.MULTIPLANAR)
  })

  it('"v" cycles the view mode and wraps modulo 5 (RENDER -> AXIAL)', () => {
    const props = makeKbProps({ sliceType: signal(SLICE_TYPE.RENDER) })
    render(<Menu {...(props as unknown as AppProps)} />)

    pressKey('v')
    expect(props.sliceType.value).toBe(SLICE_TYPE.AXIAL) // (4 + 1) % 5
  })

  it('"u" cycles UI visibility 3 -> 2 -> 0 -> 3', () => {
    const props = makeKbProps({ hideUI: signal(3) })
    render(<Menu {...(props as unknown as AppProps)} />)

    pressKey('u')
    expect(props.hideUI.value).toBe(2)
    pressKey('u')
    expect(props.hideUI.value).toBe(0)
    pressKey('u')
    expect(props.hideUI.value).toBe(3)
  })
})

// Menu's signal effects must start once, not once per render.
describe('Menu effects', () => {
  it('apply a change once, however often Menu re-rendered', () => {
    let reads = 0
    const nv = makeKbNv()
    Object.defineProperty(nv, 'volumeIsNearestInterpolation', {
      get: () => {
        reads++
        return false
      },
      set: () => {},
    })
    const props = makeKbProps({ nvArray: signal([nv]) })
    const { rerender } = render(<Menu {...(props as unknown as AppProps)} />)
    // A new appInfo each time; with unchanged props Preact skips the render.
    for (let i = 0; i < 5; i++) {
      rerender(<Menu {...(props as unknown as AppProps)} appInfo={{ version: `v${i}` }} />)
    }

    reads = 0
    props.nvArray.value = [nv]
    expect(reads).toBe(1)
  })
})

describe('S opens the color scale of the last layer', () => {
  const layer = { calMin: 0, calMax: 1, opacity: 1, colormap: 'gray' }
  it.each([
    ['nothing without an image', undefined, 0],
    ['nothing for a surface without layers', { meshes: [{ layers: [] }] }, 0],
    ['the image, also with a surface', { volumes: [layer], meshes: [{ layers: [] }] }, 1],
  ])('%s', (_, content, boxes) => {
    const nv = { ...makeKbNv(), colormapNames: () => ['Gray'], ...content }
    const nvArray = signal(content ? [nv] : [])
    const { container } = render(<Menu {...(makeKbProps({ nvArray }) as unknown as AppProps)} />)
    pressKey('s')
    return vi.waitFor(() => expect(container.querySelectorAll('select')).toHaveLength(boxes))
  })
})

describe('Header menu', () => {
  it('lists Show Header, which opens the header of the selected image', async () => {
    const showModal = vi.fn()
    HTMLDialogElement.prototype.showModal = showModal
    const nv = { ...makeKbNv(), volumes: [{ hdr: { toFormattedString: () => 'sizeof_hdr: 348' } }] }
    render(
      <Menu
        {...(makeKbProps({
          nvArray: signal([nv]),
          settings: signal({ ...makeKbProps().settings.value, menuItems: { header: true } }),
        }) as unknown as AppProps)}
      />,
    )

    fireEvent.click(screen.getByTestId('menu-item-dropdown-Header'))
    fireEvent.click(await screen.findByText('Show Header'))

    expect(showModal).toHaveBeenCalled()
    expect(await screen.findByText(/sizeof_hdr: 348/)).toBeTruthy()
  })
})

describe('Top menu buttons', () => {
  it('View opens its menu instead of resetting the view; Reset View is an entry', async () => {
    const nv = { ...makeKbNv(), pan2Dxyzmm: [1, 1, 1, 1] }
    render(<Menu {...(makeKbProps({ nvArray: signal([nv]) }) as unknown as AppProps)} />)
    const view = screen.getByRole('button', { name: 'View' })

    fireEvent.click(view)

    expect(view.getAttribute('aria-expanded')).toBe('true')
    expect(await screen.findByText('Axial')).toBeTruthy()
    expect(nv.pan2Dxyzmm).toEqual([1, 1, 1, 1])

    fireEvent.click(screen.getByText('Reset View'))
    expect(nv.pan2Dxyzmm).toEqual([0, 0, 0, 1])
    expect(screen.queryByText('Axial')).toBeNull()
  })

  it('a second click on the button closes its menu', async () => {
    render(<Menu {...(makeKbProps() as unknown as AppProps)} />)
    const view = screen.getByRole('button', { name: 'View' })

    fireEvent.click(view)
    await screen.findByText('Axial')
    fireEvent.click(view)

    expect(screen.queryByText('Axial')).toBeNull()
    expect(view.getAttribute('aria-expanded')).toBe('false')
  })

  it('Select toggles selection mode with its label and opens options with its caret', async () => {
    const props = makeKbProps({ nvArray: signal([makeKbNv(), makeKbNv()]) })
    render(<Menu {...(props as unknown as AppProps)} />)
    const select = screen.getByRole('button', { name: 'Select' })

    fireEvent.click(select)
    expect(select.getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByText('Select All')).toBeNull()
    fireEvent.click(select)
    expect(select.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(screen.getByRole('button', { name: 'Select options' }))
    expect(await screen.findByText('Select All')).toBeTruthy()
    expect(select.getAttribute('aria-pressed')).toBe('true')
  })
})

describe('Overlay menu with several tiles', () => {
  const volume = (name: string) => ({ name, hdr: {} })
  const makeTile = (names: string[]) => {
    const nv = {
      ...makeKbNv(),
      volumes: names.map(volume),
      signals: [],
      removeVolume: vi.fn(async (i: number) => {
        nv.volumes.splice(i, 1)
      }),
    }
    return nv
  }
  const renderTiles = (tiles: any[], selected?: number) => {
    const settings = { ...makeKbProps().settings.value, menuItems: { overlay: true } }
    const props = makeKbProps({ nvArray: signal(tiles), settings: signal(settings) })
    render(<Menu {...(props as unknown as AppProps)} />)
    if (selected !== undefined) {
      fireEvent.click(screen.getByRole('button', { name: 'Select' }))
      act(() => {
        props.selection.value = [selected]
      })
    }
    const button = screen.queryByTestId('menu-item-dropdown-Overlay')
    if (button) fireEvent.click(button)
    return props
  }

  afterEach(() => {
    delete (globalThis as any).vscode
  })

  it('offers Replace and Remove for the last tile, which they act on', async () => {
    renderTiles([makeTile(['a', 'a-overlay']), makeTile(['b'])])
    expect(await screen.findByText('Add')).toBeTruthy()
    expect(screen.queryByText('Replace')).toBeNull()
    expect(screen.queryByText('Remove')).toBeNull()
  })

  it('follows what is loaded into the tile', () => {
    const postMessage = vi.fn()
    ;(globalThis as any).vscode = { postMessage }
    const tile = makeTile([])
    const props = renderTiles([tile])
    const typeOnShortcut = (...names: string[]) => {
      act(() => {
        tile.volumes.push(...names.map(volume))
        props.nvArray.value = [...props.nvArray.value]
      })
      fireEvent.keyDown(window, { key: 'l', ctrlKey: true })
      return postMessage.mock.lastCall![0].body.type
    }
    expect(typeOnShortcut('a')).toBe('overlay')
    expect(typeOnShortcut('a-overlay')).toBe('replaceOverlay')
  })

  it('removes the overlay of the tile the menu is shown for', async () => {
    const tiles = [makeTile(['a', 'a-overlay']), makeTile(['b', 'b-overlay'])]
    renderTiles(tiles)
    fireEvent.click(await screen.findByText('Remove'))
    expect(tiles.map((t) => t.volumes.map((v) => v.name))).toEqual([['a', 'a-overlay'], ['b']])
  })

  it('leaves the overlay in place until the host sends the new file', async () => {
    const postMessage = vi.fn()
    ;(globalThis as any).vscode = { postMessage }
    const tiles = [makeTile(['a', 'a-overlay']), makeTile(['b'])]
    renderTiles(tiles, 0)
    fireEvent.click(await screen.findByText('Replace'))
    expect(postMessage).toHaveBeenCalledWith({
      type: 'addOverlay',
      body: { type: 'replaceOverlay', index: 0 },
    })
    expect(tiles[0].volumes).toHaveLength(2)
  })
})
