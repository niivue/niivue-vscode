import { signal } from '@preact/signals'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../dicom', () => ({ dicomToNifti: vi.fn() }))
vi.mock('@niivue/minc-loader', () => ({ mnc2nii: vi.fn() }))

vi.mock('@niivue/niivue', () => {
  class NiiVueGPU extends EventTarget {
    volumes: any[] = []
    meshes: any[] = []
    signals: unknown[] = []
    sliceType = 3
    crosshairWidth = 1
    isRadiological = false
    isColorbarVisible = false
    volumeIsNearestInterpolation = false
    vox = [0, 0, 0]
    model = { layout: {}, ui: { isRulerVisible: false }, scene: { azimuth: 0 } }
    addVolume = vi.fn(async ({ name }: { name: string }) => {
      if (name.startsWith('broken')) throw new Error('Not an image')
      const volume = { id: `${name}-id`, name, dimsRAS: [3, 4, 5, 6], hdr: { xyzt_units: 3 } }
      this.volumes.push(volume)
    })
    serializeDocument = () => new Uint8Array([1])
    vox2mm = (vox: number[]) => vox.map((v) => v * 1000)
    mm2vox = (mm: number[]) => mm.map((v) => v / 1000)
    setCrosshairPos = (mm: number[]) => {
      this.vox = this.mm2vox(mm)
      this.createOnLocationChange()
    }
    createOnLocationChange = () => {
      const values = this.volumes.map(({ id, name }, i) => ({
        id,
        name,
        value: 7,
        // The second volume starts two voxels further to the right.
        vox: [this.vox[0] - 2 * i, this.vox[1], this.vox[2]],
      }))
      const detail = { mm: new Float32Array(this.vox2mm(this.vox)), vox: this.vox, values }
      this.dispatchEvent(new CustomEvent('locationChange', { detail }))
    }
  }
  return {
    __esModule: true,
    default: NiiVueGPU,
    SLICE_TYPE: { AXIAL: 0, CORONAL: 1, SAGITTAL: 2, MULTIPLANAR: 3, RENDER: 4, NONE: 5 },
    DRAG_MODE: { crosshair: 8 },
  }
})

import type { AppProps } from '../components/AppProps'
import { defaultSettings } from '../settings'
import { createViewerCommands } from '../viewerCommands'

const file = (name: string) => ({ name, data: new ArrayBuffer(64) })

function makeViewer() {
  const props = {
    nvArray: signal<any[]>([]),
    selection: signal<number[]>([]),
    sliceType: signal(3),
    settings: signal({ ...defaultSettings }),
  } as unknown as AppProps
  // In place of the canvases, which let the instances load.
  props.nvArray.subscribe((viewers) => viewers.forEach((nv) => nv.allowLoading()))
  return { props, commands: createViewerCommands(props) }
}

describe('commands of the own GUI', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('opens each file as a scene that can be used at once', async () => {
    const { props, commands } = makeViewer()
    const [first, second] = await commands.openFiles([file('a.nrrd'), file('b.nrrd')])
    props.selection.value = [1]

    expect(await commands.describeScenes()).toEqual([
      { scene: first, isActive: false, volumes: [{ name: 'a.nrrd', dims: [4, 5, 6] }], meshes: [] },
      { scene: second, isActive: true, volumes: [{ name: 'b.nrrd', dims: [4, 5, 6] }], meshes: [] },
    ])
  })

  it('needs a scene named once several are open, and keeps names when others close', async () => {
    const { props, commands } = makeViewer()
    const [first, second] = await commands.openFiles([file('a.nrrd'), file('b.nrrd')])

    await expect(commands.getView()).rejects.toThrow(`${first} (a.nrrd), ${second} (b.nrrd)`)
    await expect(commands.getView({ scene: 'other' })).rejects.toThrow('no scene other')
    expect((await commands.readVoxel({ scene: second })).scene).toBe(second)

    props.nvArray.value = props.nvArray.value.slice(1)
    expect((await commands.readVoxel()).scene).toBe(second)
    await expect(commands.getView({ scene: first })).rejects.toThrow('no scene')
  })

  it('gives a scene a new name once its first image is another, whoever replaced it', async () => {
    const { props, commands } = makeViewer()
    const [first] = await commands.openFiles([file('a.nrrd')])
    const nv = props.nvArray.value[0] as any // the mock lets its images be set
    const named = async () => (await commands.describeScenes())[0].scene

    const [image] = nv.volumes
    const other = { ...image, name: 'b.nrrd' }
    nv.volumes = [image, other]
    nv.meshes = [{ name: 'c.mz3' }]
    expect(await named()).toBe(first)

    nv.volumes = [other, image]
    const reordered = await named()
    expect(reordered).not.toBe(first)
    await expect(commands.getView({ scene: first })).rejects.toThrow('no scene')

    nv.volumes = []
    const mesh = await named()
    expect([first, reordered]).not.toContain(mesh)

    // An earlier image does not bring its name back.
    nv.volumes = [image]
    expect([first, reordered, mesh]).not.toContain(await named())
  })

  it('rejects with the reason a file cannot be opened, and describes it', async () => {
    const { commands } = makeViewer()
    await expect(commands.openFiles([file('broken.nrrd')])).rejects.toThrow('Not an image')
    expect(await commands.describeScenes()).toMatchObject([{ error: 'Not an image' }])
    await expect(commands.getView()).rejects.toThrow('Not an image')
  })

  it('rejects when the tile is closed before it is loaded', async () => {
    const { props, commands } = makeViewer()
    props.nvArray.subscribe((viewers) => {
      if (viewers.length > 0) queueMicrotask(() => (props.nvArray.value = []))
    })
    const opening = commands.openFiles([file('a.nrrd')])
    await expect(opening).rejects.toThrow('closed while loading')
  })

  it('reads a voxel in millimeters, with null where an overlay has none', async () => {
    const { commands } = makeViewer()
    await commands.openFiles([file('a.nrrd')])
    await commands.openFiles([file('b.nrrd')], { add: true })

    // The volume is in micrometers.
    const location = await commands.readVoxel({ at: { mm: [1, 2, 3] } })
    expect(location).toMatchObject({
      mm: [1, 2, 3],
      vox: [1, 2, 3],
      values: [
        { name: 'a.nrrd', value: 7, vox: [1, 2, 3] },
        { name: 'b.nrrd', value: null },
      ],
    })
    expect(await commands.readVoxel({ at: { vox: [1, 2, 3] } })).toEqual(location)
    expect(await commands.readVoxel()).toEqual(location)
    await expect(commands.readVoxel({ at: { vox: [4, 0, 0] } })).rejects.toThrow('4 x 5 x 6')
  })

  it('reports a changed setting, but not the camera or one set to what it was', async () => {
    const { props, commands } = makeViewer()
    await commands.openFiles([file('a.nrrd')])
    const cb = vi.fn()
    commands.on('documentChanged', cb)
    const nv = props.nvArray.value[0]
    const change = () => nv.dispatchEvent(new CustomEvent('change', { detail: {} }))
    change()
    nv.model.scene.azimuth = 90
    change()
    expect(cb).not.toHaveBeenCalled()
    nv.model.ui.isRulerVisible = true
    change()
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('does not add to another scene when the one meant closes', async () => {
    const { props, commands } = makeViewer()
    const [scene] = await commands.openFiles([file('a.nrrd'), file('b.nrrd')])
    const [first, second] = props.nvArray.value
    vi.mocked(first.addVolume).mockImplementationOnce(async () => {
      props.nvArray.value = [second]
      return first
    })
    const adding = commands.openFiles([file('c.nrrd'), file('d.nrrd')], { add: true, scene })
    await expect(adding).rejects.toThrow('was closed')
    expect(second.volumes).toHaveLength(1)
  })

  it('rejects when the scene closes while the last file is added', async () => {
    const { props, commands } = makeViewer()
    const [scene] = await commands.openFiles([file('a.nrrd')])
    const [nv] = props.nvArray.value
    vi.mocked(nv.addVolume).mockImplementationOnce(async () => {
      props.nvArray.value = []
      return nv
    })
    const adding = commands.openFiles([file('b.nrrd')], { add: true, scene })
    await expect(adding).rejects.toThrow('was closed')
  })

  it('resolves the links of a scene from a download link against its URL', async () => {
    const { commands, props } = makeViewer()
    const loadDocument = vi.fn(async (_: File) => {})
    props.nvArray.subscribe((viewers) =>
      viewers.forEach((nv) => Object.assign(nv, { loadDocument })),
    )
    const json = JSON.stringify({ volumes: [{ url: 'brain.nii.gz' }] })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(json)),
    )
    const url = 'https://data.example/study/download?id=1'
    await commands.openFiles([{ name: 'scene.nvd.json', url }])
    const document = loadDocument.mock.calls[0]![0]
    const text = await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.readAsText(document)
    })
    expect(text).toContain('https://data.example/study/brain.nii.gz')
    vi.unstubAllGlobals()
  })

  it('fetches a URL that does not end in the name of the file', async () => {
    const { props, commands } = makeViewer()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array(64))),
    )
    await commands.openFiles([{ name: 'a.nrrd', url: 'https://data.example/download?id=1' }])
    expect(props.nvArray.value[0].volumes[0].name).toBe('a.nrrd')
    vi.unstubAllGlobals()
  })

  it('reports the crosshair of every scene until disposed', async () => {
    const { commands } = makeViewer()
    const seen: string[] = []
    const subscription = commands.on('locationChanged', ({ scene }) => seen.push(scene))
    const [scene] = await commands.openFiles([file('a.nrrd')])
    seen.length = 0
    await commands.readVoxel({ at: { vox: [1, 1, 1] } })
    expect(seen).toEqual([scene])
    subscription.dispose()
    await commands.readVoxel({ at: { vox: [2, 1, 1] } })
    expect(seen).toHaveLength(1)
  })

  it('sets a part of the view and returns all of it', async () => {
    const { commands } = makeViewer()
    await commands.openFiles([file('a.nrrd')])
    const before = await commands.getView()
    const after = await commands.setView({ slice: 'coronal', radiological: true })
    expect(after).toEqual({ ...before, slice: 'coronal', radiological: true })
    await expect(commands.setView({ slice: 'top' as never })).rejects.toThrow('no slice "top"')
  })
})
