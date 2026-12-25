import { signal } from '@preact/signals'
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * Characterization tests for the three riskiest @niivue/niivue v1 transforms,
 * driven through the public message bus (handleMessage) with a mocked NiiVue
 * instance. These lock the new call shapes so a regression in the loader/overlay
 * rewrites is caught without a WebGL context:
 *   (a) addMeshOverlay -> nv.addMeshLayer(0, { colormap, opacity, calMin, calMax })
 *   (b) the overlay loader wraps in-memory buffers in a File and calls
 *       nv.addVolume / nv.addMesh with url instanceof File
 *   (c) ExtendedNiivue passes the renamed constructor options
 *       (primaryDragMode / isDragDropEnabled) and no longer defines
 *       mouseMoveListener.
 */

// Capture the options the ExtendedNiivue base constructor receives.
const ctorOpts: Array<Record<string, unknown>> = []

vi.mock('@niivue/niivue', () => {
  class NiiVueGPU {
    constructor(opts?: Record<string, unknown>) {
      ctorOpts.push(opts ?? {})
    }
    // methods the migrated code calls on a real instance
    attachToCanvas = vi.fn().mockResolvedValue(undefined)
    addEventListener = vi.fn()
    addVolume = vi.fn().mockResolvedValue(undefined)
    addMesh = vi.fn().mockResolvedValue(undefined)
    addMeshLayer = vi.fn().mockResolvedValue(undefined)
    setVolume = vi.fn().mockResolvedValue(undefined)
    setMeshLayerProperty = vi.fn().mockResolvedValue(undefined)
    updateGLVolume = vi.fn().mockResolvedValue(undefined)
    // a real-ish mutable surface the overlay/curvature path reads
    meshes: Array<{ layers: unknown[] }> = []
    volumes: unknown[] = []
    isColorbarVisible = false
  }
  return {
    __esModule: true,
    default: NiiVueGPU,
    SLICE_TYPE: { AXIAL: 0, CORONAL: 1, SAGITTAL: 2, MULTIPLANAR: 3, RENDER: 4 },
    DRAG_MODE: { none: 0, contrast: 1, measurement: 2, pan: 3, slicer3D: 4, callbackOnly: 5, roiSelection: 6, angle: 7, crosshair: 8, windowing: 9 },
  }
})

// Import AFTER the mock is registered.
import { clearOverlayErrors, ExtendedNiivue, handleMessage } from '../events'
import { defaultSettings } from '../settings'
import { labelColormap } from '../utility'
import type { NVImage } from '@niivue/niivue'

function makeAppProps(nv: any) {
  return {
    nvArray: signal([nv]),
    selection: signal<number[]>([0]),
    selectionMode: signal(0),
    hideUI: signal(3),
    sliceType: signal(3),
    location: signal(''),
    settings: signal({ ...defaultSettings }),
    syncedIndices: signal(new Set<number>()),
  } as any
}

// A mock nv instance with one loaded mesh, matching the overlay code's
// expectations (nv.meshes[0].layers, addMeshLayer, updateGLVolume, ...).
function makeMeshNv() {
  const nv = {
    isNew: false,
    meshes: [{ name: 'lh.pial', layers: [] as unknown[] }],
    volumes: [] as unknown[],
    signals: [] as unknown[],
    isColorbarVisible: false,
    addMeshLayer: vi.fn().mockResolvedValue(undefined),
    setMeshLayerProperty: vi.fn().mockResolvedValue(undefined),
    updateGLVolume: vi.fn().mockResolvedValue(undefined),
    overlayErrors: [] as string[],
    addVolume: vi.fn().mockResolvedValue(undefined),
    addMesh: vi.fn(async ({ name }: { url: File; name: string }) => {
      nv.meshes.push({ name, layers: [] })
    }),
  }
  return nv
}

afterEach(() => {
  ctorOpts.length = 0
  vi.clearAllMocks()
})

describe('(a) addMeshOverlay -> nv.addMeshLayer(0, opts)', () => {
  it('loads a mesh overlay as layer on mesh index 0 with the expected options', async () => {
    const nv = makeMeshNv()
    const data = new Uint8Array([1, 2, 3, 4]).buffer
    await handleMessage(
      { type: 'addMeshOverlay', body: { index: 0, uri: 'overlay.gii', data } },
      makeAppProps(nv),
    )

    expect(nv.addMeshLayer).toHaveBeenCalledTimes(1)
    const [meshIndex, opts] = nv.addMeshLayer.mock.calls[0]
    expect(meshIndex).toBe(0)
    expect(opts.url).toBeInstanceOf(File)
    expect(opts.name).toBe('overlay.gii')
    expect(opts.opacity).toBe(0.7)
    expect(opts.colormap).toBe(defaultSettings.defaultMeshOverlayColormap || 'hsv')
    expect(nv.isColorbarVisible).toBe(true)
  })

  it('curvature overlay hides its own colorbar via setMeshLayerProperty(0, n, { isColorbarVisible: false })', async () => {
    const nv = makeMeshNv()
    // simulate addMeshLayer appending a layer so layerNumber resolves to 0
    nv.addMeshLayer.mockImplementation(async () => {
      nv.meshes[0].layers.push({})
    })
    const data = new Uint8Array([9, 9]).buffer
    await handleMessage(
      { type: 'addMeshCurvature', body: { index: 0, uri: 'lh.curv', data } },
      makeAppProps(nv),
    )

    expect(nv.addMeshLayer).toHaveBeenCalledTimes(1)
    const curvOpts = nv.addMeshLayer.mock.calls[0][1]
    expect(curvOpts.colormap).toBe('gray')
    expect(curvOpts.calMin).toBe(0.3)
    expect(curvOpts.calMax).toBe(0.5)
    expect(nv.setMeshLayerProperty).toHaveBeenCalledWith(0, 0, { isColorbarVisible: false })
  })
})

describe('(b) overlay loader wraps in-memory buffers in a File', () => {
  it('image overlay -> nv.addVolume({ url: File, ... })', async () => {
    const nv = makeMeshNv()
    const data = new Uint8Array([0, 1, 2, 3]).buffer
    await handleMessage(
      { type: 'overlay', body: { index: 0, uri: 'overlay.nii.gz', data } },
      makeAppProps(nv),
    )

    expect(nv.addVolume).toHaveBeenCalledTimes(1)
    const arg = nv.addVolume.mock.calls[0][0]
    expect(arg.url).toBeInstanceOf(File)
    expect(arg.name).toBe('overlay.nii.gz')
  })

  it('image overlay with empty data loads from the URL (regression: url is the uri, not "")', async () => {
    // A URL-load overlay carries data: '' (empty string). url must fall back to
    // item.uri; an empty string would make NiiVue throw "prepareVolume requires
    // a url or an NVImage object".
    const nv = makeMeshNv()
    await handleMessage(
      { type: 'overlay', body: { index: 0, uri: 'https://example.test/ov.nii.gz', data: '' } },
      makeAppProps(nv),
    )
    expect(nv.addVolume).toHaveBeenCalledTimes(1)
    expect(nv.addVolume.mock.calls[0][0].url).toBe('https://example.test/ov.nii.gz')
  })

  it('mesh overlay (non-image uri) -> nv.addMesh({ url: File, ... })', async () => {
    const nv = makeMeshNv()
    const data = new Uint8Array([5, 6, 7]).buffer
    await handleMessage(
      { type: 'overlay', body: { index: 0, uri: 'brain.obj', data } },
      makeAppProps(nv),
    )

    expect(nv.addMesh).toHaveBeenCalledTimes(1)
    const arg = nv.addMesh.mock.calls[0][0]
    expect(arg.url).toBeInstanceOf(File)
    expect(arg.name).toBe('brain.obj')
  })
})

describe('(b2) surface data added as an overlay becomes a mesh layer', () => {
  it('.annot overlay on a mesh -> nv.addMeshLayer, not nv.addMesh', async () => {
    const nv = makeMeshNv()
    const data = new Uint8Array([1, 2, 3]).buffer
    await handleMessage(
      { type: 'overlay', body: { index: 0, uri: 'lh.aparc.annot', data } },
      makeAppProps(nv),
    )

    expect(nv.addMesh).not.toHaveBeenCalled()
    expect(nv.addMeshLayer).toHaveBeenCalledTimes(1)
    const [meshIndex, opts] = nv.addMeshLayer.mock.calls[0]
    expect(meshIndex).toBe(0)
    expect(opts.name).toBe('lh.aparc.annot')
    expect(opts.url).toBeInstanceOf(File)
  })

  it('repacks a number[] buffer and drops the query from the layer file name', async () => {
    const nv = makeMeshNv()
    await handleMessage(
      { type: 'overlay', body: { index: 0, uri: 'https://example.test/lh.aparc.annot?v=2', data: [1, 2, 3] } },
      makeAppProps(nv),
    )

    const file = nv.addMeshLayer.mock.calls[0][1].url as File
    expect(file.name).toBe('lh.aparc.annot')
    expect(file.size).toBe(3)
  })

  it('surface data without a mesh to draw on still goes to nv.addMesh', async () => {
    const nv = makeMeshNv()
    nv.meshes = []
    const data = new Uint8Array([1, 2, 3]).buffer
    await handleMessage(
      { type: 'overlay', body: { index: 0, uri: 'lh.thickness', data } },
      makeAppProps(nv),
    )

    expect(nv.addMeshLayer).not.toHaveBeenCalled()
    expect(nv.addMesh).toHaveBeenCalledTimes(1)
  })
})

describe('(b3) FreeSurfer .label files', () => {
  const bytes = () => new Uint8Array([1]).buffer

  it('binds the .label files of one message into one layer, above the other data', async () => {
    const nv = makeMeshNv()
    const uri = ['lh.BA1.label', 'lh.curv', 'lh.V1.label']
    const data = uri.map(bytes)
    await handleMessage({ type: 'addMeshOverlay', body: { index: 0, uri, data } }, makeAppProps(nv))

    const layers = nv.addMeshLayer.mock.calls.map(([, opts]) => opts)
    expect(layers).toHaveLength(2)
    expect(layers[0].name).toBe('lh.curv')
    expect(layers[1].url.map((f: File) => f.name)).toEqual(['lh.BA1.label', 'lh.V1.label'])
  })

  it('leaves the window and negative colormap of a single .label to its reader', async () => {
    const nv = makeMeshNv()
    await handleMessage(
      { type: 'overlay', body: { index: 0, uri: 'lh.V1.label', data: bytes() } },
      makeAppProps(nv),
    )

    const opts = nv.addMeshLayer.mock.calls[0][1]
    expect(opts.url).toBeInstanceOf(File)
    expect(opts.calMin).toBeUndefined()
    expect(opts.colormapNegative).toBeUndefined()
  })

  it('names files fetched from URLs by their decoded file name', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(1))))
    const nv = makeMeshNv()
    const uri = ['https://example.test/a%20b/lh.my%20area.label?v=1', 'https://example.test/lh.V1.label']
    await handleMessage(
      { type: 'addMeshOverlay', body: { index: 0, uri, data: [undefined, undefined] } },
      makeAppProps(nv),
    )
    vi.unstubAllGlobals()

    const files = nv.addMeshLayer.mock.calls[0][1].url as File[]
    expect(files.map((f) => f.name)).toEqual(['lh.my area.label', 'lh.V1.label'])
  })

  it('shows the reason a host could not read the file', async () => {
    const nv = makeMeshNv()
    const body = { index: 0, uri: 'lh.curv', loadError: '404 Not Found' }
    await expect(handleMessage({ type: 'overlay', body }, makeAppProps(nv))).rejects.toThrow('404')
    expect(nv.addMeshLayer).not.toHaveBeenCalled()
    expect(nv.overlayErrors).toEqual(['Could not add lh.curv: 404 Not Found'])
  })

  it('adds the remaining files when one fails, and reports the failure', async () => {
    const nv = makeMeshNv()
    nv.addMeshLayer.mockRejectedValueOnce(new Error('bad curv'))
    const uri = ['lh.curv', 'lh.thickness']
    const props = makeAppProps(nv)
    const before = props.nvArray.value
    await expect(
      handleMessage({ type: 'overlay', body: { index: 0, uri, data: uri.map(bytes) } }, props),
    ).rejects.toThrow('bad curv')
    expect(nv.addMeshLayer).toHaveBeenCalledTimes(2)
    expect(props.nvArray.value).not.toBe(before) // the menus see the layer that loaded
    expect(nv.overlayErrors).toEqual(['Could not add lh.curv: bad curv'])

    await handleMessage({ type: 'overlay', body: { index: 0, uri: 'lh.curv', data: bytes() } }, props)
    expect(nv.overlayErrors).toEqual([])
  })

  it('keeps the message of a failed file when another one is added', async () => {
    const nv = makeMeshNv()
    nv.addMeshLayer.mockRejectedValueOnce(new Error('bad curv'))
    const props = makeAppProps(nv)
    const add = (uri: string) =>
      handleMessage({ type: 'overlay', body: { index: 0, uri, data: bytes() } }, props)
    await expect(add('lh.curv')).rejects.toThrow('bad curv')
    await add('lh.thickness')
    expect(nv.overlayErrors).toEqual(['Could not add lh.curv: bad curv'])

    clearOverlayErrors(nv as any, ['lh.thickness'])
    expect(nv.overlayErrors).toHaveLength(1)
    clearOverlayErrors(nv as any, ['lh.curv'])
    expect(nv.overlayErrors).toEqual([])
  })

  it('shows one message when the same file fails twice at the same time', async () => {
    const nv = makeMeshNv()
    nv.addMeshLayer.mockRejectedValue(new Error('bad curv'))
    const props = makeAppProps(nv)
    const body = { index: 0, uri: 'lh.curv', data: bytes() }
    await Promise.allSettled([
      handleMessage({ type: 'overlay', body }, props),
      handleMessage({ type: 'overlay', body }, props),
    ])
    expect(nv.overlayErrors).toEqual(['Could not add lh.curv: bad curv'])
  })

  it('reports the unreadable one of two surfaces added at the same time', async () => {
    const nv = makeMeshNv()
    nv.addMesh.mockImplementation(async ({ name }) => {
      if (name === 'good.gii') nv.meshes.push({ name, layers: [] })
    })
    const props = makeAppProps(nv)
    const results = await Promise.allSettled(
      ['good.gii', 'broken.stl'].map((uri) =>
        handleMessage({ type: 'overlay', body: { index: 0, uri, data: bytes() } }, props),
      ),
    )
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
    expect(nv.overlayErrors).toEqual([expect.stringContaining('broken.stl')])
  })

  it('reports a surface that NiiVue did not add', async () => {
    const nv = makeMeshNv()
    nv.addMesh.mockResolvedValueOnce(undefined)
    await expect(
      handleMessage(
        { type: 'overlay', body: { index: 0, uri: 'https://example.test/a%20b/broken.gii?v=1', data: bytes() } },
        makeAppProps(nv),
      ),
    ).rejects.toThrow('could not be read')
    expect(nv.overlayErrors[0]).toMatch(/^Could not add broken\.gii: /)
  })

  it('keeps the previous layer when its replacement fails', async () => {
    const nv = makeMeshNv()
    nv.meshes[0].layers = ['old']
    nv.addMeshLayer.mockRejectedValueOnce(new Error('bad curv'))
    await expect(
      handleMessage(
        { type: 'replaceMeshOverlay', body: { index: 0, uri: 'lh.curv', data: bytes() } },
        makeAppProps(nv),
      ),
    ).rejects.toThrow('bad curv')
    expect(nv.meshes[0].layers).toEqual(['old'])
  })

  it('replaces only the previous last layer by several files', async () => {
    const nv = makeMeshNv()
    nv.meshes[0].layers = ['sulc', 'old']
    nv.addMeshLayer.mockImplementation(async (_: number, { name }: { name: string }) => {
      nv.meshes[0].layers.push(name)
    })
    const uri = ['lh.curv', 'lh.thickness']
    await handleMessage(
      { type: 'replaceMeshOverlay', body: { index: 0, uri, data: uri.map(bytes) } },
      makeAppProps(nv),
    )
    expect(nv.meshes[0].layers).toEqual(['sulc', 'lh.curv', 'lh.thickness'])
  })

  it.each([
    ['one file', { uri: 'lh.V1.label', data: bytes() }],
    ['several files', { uri: ['lh.BA1.label', 'lh.V1.label'], data: [bytes(), bytes()] }],
  ])('asks for a surface when there is none: %s', async (_, files) => {
    const nv = makeMeshNv()
    nv.meshes = []
    await expect(
      handleMessage({ type: 'overlay', body: { index: 0, ...files } }, makeAppProps(nv)),
    ).rejects.toThrow('Open a surface')
  })
})

describe('(b4) segmentation overlays keep their label colors', () => {
  function makeVolumeNv(hdr: object) {
    const nv = {
      ...makeMeshNv(),
      meshes: [],
      setVolume: vi.fn().mockResolvedValue(undefined),
      prepareVolume: vi.fn(async (vol: object) => ({ ...vol, colormap: 'freesurfer' })),
    }
    nv.addVolume.mockImplementation(async ({ name }: { name: string }) => {
      nv.volumes.push({ name, hdr, colormapLabel: null })
    })
    return nv
  }
  const overlay = { index: 0, uri: 'aseg.mgz', data: new Uint8Array([1]).buffer }

  it('replaces the default overlay colormap by the label colors', async () => {
    const nv = makeVolumeNv({ intent_code: 1002, intent_name: 'freesurfer' })
    await handleMessage({ type: 'overlay', body: overlay }, makeAppProps(nv))
    expect(nv.setVolume).toHaveBeenCalledWith(0, { colormap: 'freesurfer' })
  })

  it('offers and shows the random colors NiiVue picks for IDs outside the FreeSurfer table', async () => {
    const nv = makeVolumeNv({ intent_code: 1002, intent_name: 'freesurfer' })
    nv.prepareVolume.mockImplementation(async (vol) => ({ ...vol, colormap: 'Random' }))
    await handleMessage({ type: 'overlay', body: overlay }, makeAppProps(nv))
    expect(nv.prepareVolume.mock.calls[0][0]).toMatchObject({ colormap: undefined })
    expect(nv.setVolume).toHaveBeenCalledWith(0, { colormap: 'Random' })
    expect(labelColormap(nv.volumes[0] as NVImage)).toBe('Random')
  })

  it('decodes the plus sign NiiVue recognizes a segmentation by', async () => {
    const nv = makeVolumeNv({ intent_code: 1002, intent_name: 'freesurfer' })
    const uri = 'file:///my%20study/apas%2Bhead.mgz'
    await handleMessage({ type: 'overlay', body: { ...overlay, uri } }, makeAppProps(nv))
    expect(nv.addVolume.mock.calls[0][0].name).toBe('file:///my%20study/apas+head.mgz')
    expect(nv.setVolume).toHaveBeenCalledWith(0, { colormap: 'freesurfer' })
  })

  it('keeps a colormap the host asked for', async () => {
    const nv = makeVolumeNv({ intent_code: 1002, intent_name: 'freesurfer' })
    await handleMessage({ type: 'overlay', body: { ...overlay, colormap: 'red' } }, makeAppProps(nv))
    expect(nv.setVolume).not.toHaveBeenCalled()
  })

  it('leaves other volumes alone', async () => {
    const nv = makeVolumeNv({ intent_code: 0, intent_name: '' })
    await handleMessage({ type: 'overlay', body: overlay }, makeAppProps(nv))
    expect(nv.setVolume).not.toHaveBeenCalled()
  })
})

describe('(c) ExtendedNiivue v1 constructor options + no mouseMoveListener', () => {
  it('passes primaryDragMode / isDragDropEnabled and omits the removed hotkey/resize options', async () => {
    // initCanvas -> growNvArrayBy -> new ExtendedNiivue({...})
    const props = makeAppProps(makeMeshNv())
    // start from an empty array so initCanvas actually constructs instances
    props.nvArray.value = []
    await handleMessage({ type: 'initCanvas', body: { n: 1 } }, props)

    expect(ctorOpts.length).toBeGreaterThanOrEqual(1)
    const opts = ctorOpts[ctorOpts.length - 1]
    expect(opts.primaryDragMode).toBe(8) // DRAG_MODE.crosshair
    expect(opts.isDragDropEnabled).toBe(false)
    // removed options must not be passed
    expect('dragMode' in opts).toBe(false)
    expect('dragAndDropEnabled' in opts).toBe(false)
    expect('isResizeCanvas' in opts).toBe(false)
    expect('clipPlaneHotKey' in opts).toBe(false)
    expect('viewModeHotKey' in opts).toBe(false)
  })

  it('no longer defines a mouseMoveListener override', () => {
    expect((ExtendedNiivue.prototype as any).mouseMoveListener).toBeUndefined()
    const inst = new ExtendedNiivue({})
    expect((inst as any).mouseMoveListener).toBeUndefined()
  })
})

describe('replaceOverlay', () => {
  function makeVolumeNv() {
    const nv = {
      ...makeMeshNv(),
      meshes: [],
      volumes: [{ name: 'base.nii' }, { name: 'old.nii' }],
      addVolume: vi.fn(async ({ name }: { name: string }) => {
        nv.volumes.push({ name })
      }),
      removeVolume: vi.fn(async (i: number) => {
        nv.volumes.splice(i, 1)
      }),
    }
    return nv
  }
  const message = (uri: string) => ({
    type: 'replaceOverlay',
    body: { index: 0, uri, data: new Uint8Array([1]).buffer, colormap: 'red' },
  })

  it('removes the last overlay once the new one is there', async () => {
    const nv = makeVolumeNv()
    await handleMessage(message('new.nii'), makeAppProps(nv))
    expect(nv.volumes).toEqual([{ name: 'base.nii' }, { name: 'new.nii' }])
  })

  it('keeps the last overlay when the new one fails', async () => {
    const nv = makeVolumeNv()
    nv.addVolume.mockRejectedValue(new Error('bad file'))
    await expect(handleMessage(message('new.nii'), makeAppProps(nv))).rejects.toThrow('bad file')
    expect(nv.volumes).toEqual([{ name: 'base.nii' }, { name: 'old.nii' }])
  })

  it('never removes the image itself', async () => {
    const nv = makeVolumeNv()
    nv.volumes.pop()
    await handleMessage(message('new.nii'), makeAppProps(nv))
    expect(nv.volumes).toEqual([{ name: 'base.nii' }, { name: 'new.nii' }])
  })
})
