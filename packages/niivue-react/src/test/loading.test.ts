import { signal } from '@preact/signals'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../dicom', () => ({ dicomToNifti: vi.fn() }))
vi.mock('@niivue/minc-loader', () => ({ mnc2nii: vi.fn() }))

vi.mock('@niivue/niivue', () => {
  class NiiVueGPU {
    volumes: unknown[] = []
    meshes: unknown[] = []
    signals: unknown[] = []
    addVolume = vi.fn(async () => void this.volumes.push({}))
    createOnLocationChange = vi.fn()
  }
  return {
    __esModule: true,
    default: NiiVueGPU,
    SLICE_TYPE: { AXIAL: 0, CORONAL: 1, SAGITTAL: 2, MULTIPLANAR: 3, RENDER: 4 },
    DRAG_MODE: { crosshair: 8 },
  }
})

import type { AppProps } from '../components/AppProps'
import { dicomToNifti } from '../dicom'
import { handleMessage } from '../events'
import { defaultSettings } from '../settings'

const makeProps = () =>
  ({
    nvArray: signal<any[]>([]),
    sliceType: signal(3),
    settings: signal({ ...defaultSettings }),
  }) as unknown as AppProps

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('files that arrive while no canvas shows them', () => {
  afterEach(() => vi.restoreAllMocks())

  // .nrrd skips the NIfTI header peek.
  const message = { type: 'addImage', body: { data: new ArrayBuffer(64), uri: 'a.nrrd' } }

  it('wait for a canvas', async () => {
    const props = makeProps()
    await handleMessage(message, props)
    await settle()

    expect(props.nvArray.value[0].addVolume).not.toHaveBeenCalled()
  })

  it('load once the host allows it without one', async () => {
    const props = makeProps()
    await handleMessage(message, props)
    const nv = props.nvArray.value[0]
    nv.allowLoading()
    await settle()

    expect(nv.addVolume).toHaveBeenCalledTimes(1)
    expect(nv.isLoaded).toBe(true)
    expect(nv.uriItem).toBe(nv.volumes[0])
  })

  it('report why they cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const props = makeProps()
    await handleMessage(message, props)
    const nv = props.nvArray.value[0]
    vi.mocked(nv.addVolume).mockResolvedValue(nv)
    nv.allowLoading()
    await settle()

    expect(nv).toMatchObject({ isLoaded: false, loadError: 'The file could not be read' })
  })
})

describe('an overlay that arrives before its image', () => {
  it('does not get the address of the image', async () => {
    const props = makeProps()
    await handleMessage({ type: 'initCanvas', body: { n: 1 } }, props)
    const nv = props.nvArray.value[0]
    const overlay = { index: -1, data: new ArrayBuffer(64), uri: 'b.nrrd' }
    await handleMessage({ type: 'overlay', body: overlay }, props)
    const image = { data: new ArrayBuffer(64), uri: 'a.nrrd' }
    await handleMessage({ type: 'addImage', body: image }, props)
    nv.allowLoading()
    await settle()
    expect(nv).toMatchObject({ uri: 'a.nrrd', isLoaded: true, uriItem: undefined })
    expect(nv.volumes).toHaveLength(2)
  })

  it('is added on top of one that is loading', async () => {
    const nvs = signal<any[]>([])
    const props = { ...makeProps(), nvArray: nvs } as unknown as AppProps
    await handleMessage(
      { type: 'addImage', body: { data: new ArrayBuffer(64), uri: 'a.nrrd' } },
      props,
    )
    const [nv] = nvs.value
    nv.addVolume = async ({ url }: { url: File }) => {
      if (url.name === 'a.nrrd') await settle()
      nv.volumes.push({ name: url.name })
    }
    nv.allowLoading()
    const body = { index: -1, data: new ArrayBuffer(64), uri: 'b.nrrd' }
    await handleMessage({ type: 'overlay', body }, props)
    await nv.loaded
    expect(nv.volumes.map(({ name }: any) => name)).toEqual(['a.nrrd', 'b.nrrd'])
  })
})

describe('a DICOM folder with two series', () => {
  afterEach(() => vi.restoreAllMocks())

  it('keeps the folder for the series that gets its own canvas', async () => {
    const data = new ArrayBuffer(64)
    const converted = ['T1.nrrd', 'T2.nrrd'].map((name) => ({ name, data }))
    vi.mocked(dicomToNifti).mockResolvedValue(converted as any)
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {})
    const props = makeProps()
    const uri = ['file:///dcm/1.dcm', 'file:///dcm/2.dcm']
    await handleMessage({ type: 'addImage', body: { uri, data: [data, data] } }, props)
    props.nvArray.value[0].allowLoading()
    await settle()

    expect(post).toHaveBeenCalledTimes(1)
    await handleMessage(post.mock.calls[0][0], props)
    const [first, further] = props.nvArray.value
    expect(first).toMatchObject({ uri, seriesOf: '' })
    expect(further).toMatchObject({ uri: 'T2.nrrd', seriesOf: 'file:///dcm/1.dcm' })
  })
})
