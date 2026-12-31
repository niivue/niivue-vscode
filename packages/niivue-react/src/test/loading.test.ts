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

import { handleAgentRequest } from '../agent'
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

describe('the address that an agent gets for a loaded image', () => {
  async function loadAndAsk(seriesOf = '') {
    const nvs = signal<any[]>([])
    const props = { ...makeProps(), nvArray: nvs, selection: signal([]) } as unknown as AppProps
    const body = { data: new ArrayBuffer(64), uri: 'file:///ws/a.nrrd', seriesOf }
    await handleMessage({ type: 'addImage', body }, props)
    const [nv] = nvs.value
    nv.allowLoading()
    await settle()
    const list = async () => {
      const post = vi.fn()
      await handleAgentRequest(
        { connection: 'c', id: 1, method: 'listScenes', args: [] },
        props,
        post,
      )
      return post.mock.calls[0][0].result.scenes[0]
    }
    return { nv, list }
  }

  it.each([
    ['a file', '', { uri: 'file:///ws/a.nrrd', isSeries: false }],
    ['a further series', 'file:///ws/dcm/1.dcm', { uri: 'file:///ws/dcm/1.dcm', isSeries: true }],
  ])('of %s is left out while another image is the first', async (_, seriesOf, named) => {
    const { nv, list } = await loadAndAsk(seriesOf)
    expect(await list()).toMatchObject(named)
    nv.volumes.push({ name: 'b.nii' })
    expect(await list()).toMatchObject(named)

    const [a, b] = nv.volumes
    for (const volumes of [[b], [b, a]]) {
      nv.volumes = volumes
      expect(await list()).toMatchObject({ uri: '', isSeries: false, isWholeFolder: false })
    }
    nv.volumes = [a, b]
    expect(await list()).toMatchObject(named)
  })
})

describe('an overlay that arrives while its image is still loading', () => {
  it('is added on top of it', async () => {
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
