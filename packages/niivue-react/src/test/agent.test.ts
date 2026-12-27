import { signal } from '@preact/signals'
import { describe, expect, it, vi } from 'vitest'
import { answer, handleAgentMessage } from '../agent'
import type { AppProps } from '../components/AppProps'
import { defaultSettings } from '../settings'

/** A 10 x 10 x 10 volume of 2 mm voxels whose value is i + 10 j + 100 k. */
function fakeNv() {
  const nv = Object.assign(new EventTarget(), {
    isLoaded: true,
    loadError: '',
    volumes: [{ id: 'v', name: 'brain.nii', dimsRAS: [3, 10, 10, 10] }],
    meshes: [],
    sliceType: 3,
    isRadiological: false,
    isColorbarVisible: false,
    crosshair: [5, 5, 5],
    overlayValues: [] as object[],
    drawScene: vi.fn(),
    mm2vox: (mm: number[]) => mm.map((v) => v / 2),
    vox2mm: (vox: number[]) => vox.map((v) => v * 2),
    setCrosshairPos(mm: number[]) {
      nv.crosshair = mm.map((v) => Math.round(v / 2))
      nv.createOnLocationChange()
    },
    createOnLocationChange() {
      const [i, j, k] = nv.crosshair
      const detail = {
        vox: nv.crosshair,
        mm: nv.crosshair.map((v) => v * 2),
        values: [
          { id: 'v', name: 'brain.nii', value: i + 10 * j + 100 * k, vox: nv.crosshair },
          ...nv.overlayValues,
        ],
      }
      nv.dispatchEvent(new CustomEvent('locationChange', { detail }))
    },
  })
  return nv
}

function appPropsWith(nvs: unknown[]): AppProps {
  return {
    nvArray: signal(nvs),
    sliceType: signal(3),
    settings: signal(defaultSettings),
  } as unknown as AppProps
}

const reader = (appProps: AppProps) => (params: object) => answer(appProps, 'read_voxel', params)

describe('read_voxel', () => {
  it('reads a voxel and leaves the crosshair there', async () => {
    const nv = fakeNv()
    const read_voxel = reader(appPropsWith([nv]))
    expect(read_voxel({ vox: [1, 2, 3] })).toEqual({
      vox: [1, 2, 3],
      mm: [2, 4, 6],
      values: [{ name: 'brain.nii', value: 321, vox: [1, 2, 3] }],
    })
    expect(nv.crosshair).toEqual([1, 2, 3])
    expect(read_voxel({})).toMatchObject({ vox: [1, 2, 3] })
  })

  it('reads a point in millimetres', () => {
    const read_voxel = reader(appPropsWith([fakeNv()]))
    expect(read_voxel({ mm: [2, 4, 6] })).toMatchObject({ vox: [1, 2, 3] })
  })

  it.each([{ vox: [10, 0, 0] }, { vox: [0, -1, 0] }, { mm: [0, 0, 20] }])(
    'refuses %o, outside the volume, rather than reading the edge',
    (params) => {
      const nv = fakeNv()
      const read_voxel = reader(appPropsWith([nv]))
      expect(() => read_voxel(params)).toThrow('Outside the volume, which has 10 x 10 x 10 voxels.')
      expect(nv.crosshair).toEqual([5, 5, 5])
    },
  )

  it('does not report a value where an overlay has no voxel', () => {
    const nv = fakeNv()
    nv.volumes.push({ id: 'o', name: 'lesion.nii', dimsRAS: [3, 4, 4, 4] })
    nv.overlayValues = [{ id: 'o', name: 'lesion.nii', value: 0, vox: [4, 0, 0] }]
    expect(answer(appPropsWith([nv]), 'read_voxel', { vox: [8, 0, 0] })).toMatchObject({
      values: [{ value: 8 }, { name: 'lesion.nii', value: null, outside: true }],
    })
  })
})

describe('read_voxel in a volume measured in micrometres', () => {
  it('takes and gives millimetres', () => {
    const nv = fakeNv()
    Object.assign(nv.volumes[0], { hdr: { xyzt_units: 3 } })
    const read_voxel = reader(appPropsWith([nv]))
    expect(read_voxel({ mm: [0.002, 0.004, 0.006] })).toMatchObject({
      vox: [1, 2, 3],
      mm: [0.002, 0.004, 0.006],
    })
  })
})

describe('set_view', () => {
  it('changes the view state of the app, which would otherwise undo it', async () => {
    const appProps = appPropsWith([
      Object.assign(fakeNv(), { multiplanarType: 0, showRender: 0, mosaicString: '' }),
    ])
    await answer(appProps, 'set_view', { slice: 'axial', colorbar: true })
    expect(appProps.sliceType.value).toBe(0)
    expect(appProps.settings.value.colorbar).toBe(true)
    expect(appProps.settings.value.interpolation).toBe(defaultSettings.interpolation)
  })

  const layout = { multiplanarType: 0, showRender: 0, mosaicString: '' }

  it('leaves the settings that the call does not name', async () => {
    // A surface layer turns on the color bar of its own tile.
    const appProps = appPropsWith([Object.assign(fakeNv(), layout, { isColorbarVisible: true })])
    await answer(appProps, 'set_view', { radiological: true })
    expect(appProps.settings.value.radiologicalConvention).toBe(true)
    expect(appProps.settings.value.colorbar).toBe(defaultSettings.colorbar)
  })

  it('reports the render that a tile of surfaces only shows for multiplanar', async () => {
    const appProps = appPropsWith([Object.assign(fakeNv(), layout, { volumes: [], sliceType: 0 })])
    const result: any = await answer(appProps, 'set_view', { slice: 'multiplanar' })
    expect(result.view.slice).toBe('render')
    expect(appProps.sliceType.value).toBe(3)
  })
})

describe('wait_until_loaded', () => {
  it('fails when no file could be read', async () => {
    const nv = Object.assign(fakeNv(), { isLoaded: false })
    const wait = answer(appPropsWith([nv]), 'wait_until_loaded', {}) as Promise<unknown>
    const settled = vi.fn()
    wait.then(settled, settled)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(settled).not.toHaveBeenCalled()
    nv.loadError = 'The file could not be read'
    await expect(wait).rejects.toThrow('The file could not be read')
  })

  const named = (name: string) => {
    const nv = fakeNv()
    nv.volumes[0].name = name
    return nv
  }

  it('names the tile of the file', async () => {
    const appProps = appPropsWith([named('a.nii'), named('b.nii')])
    const result: any = await answer(appProps, 'wait_until_loaded', { name: 'b.nii' })
    expect(result.tile).toBe(1)
    expect(result.note).toBeUndefined()
  })

  it('says so when no tile shows the file any more', async () => {
    const appProps = appPropsWith([named('b.nii')])
    const result: any = await answer(appProps, 'wait_until_loaded', { name: 'a.nii' })
    expect(result.note).toContain('No tile is called a.nii')
  })
})

describe('a viewer with several tiles', () => {
  it('answers for the tile that a call names', () => {
    const [a, b] = [fakeNv(), fakeNv()]
    answer(appPropsWith([a, b]), 'read_voxel', { vox: [1, 2, 3], tile: 1 })
    expect([a.crosshair, b.crosshair]).toEqual([
      [5, 5, 5],
      [1, 2, 3],
    ])
  })

  it('lists them when a call names none or a missing one', async () => {
    const appProps = appPropsWith([fakeNv(), fakeNv()])
    expect(() => answer(appProps, 'read_voxel')).toThrow(/several images.*"tile":1/)
    expect(() => answer(appProps, 'read_voxel', { tile: 2 })).toThrow('no tile 2')
    const reply = vi.fn()
    const text = JSON.stringify({ id: 1, method: 'where_am_i', params: {} })
    await handleAgentMessage({ connection: 'c', text }, appProps, reply)
    expect(JSON.parse(reply.mock.calls[0][0].text).error).toContain('several images')
  })
})

describe('handleAgentMessage', () => {
  it('answers a greeting before any image is there', async () => {
    const reply = vi.fn()
    const hello = { id: 'viewer-1', title: 'a.nii', url: 'a.nii' }
    await handleAgentMessage({ connection: 'c', hello }, appPropsWith([]), reply)
    expect(JSON.parse(reply.mock.calls[0][0].text)).toEqual({
      hello: { ...hello, state: { volume: null, crosshair: null, plane: null } },
    })
  })

  it('names the connection of the request in the answer', async () => {
    const reply = vi.fn()
    const text = JSON.stringify({ id: 1, method: 'read_voxel', params: {} })
    await handleAgentMessage({ connection: 'c', text }, appPropsWith([]), reply)
    expect(reply.mock.calls[0][0].connection).toBe('c')
  })

  it('answers a request with its id, and an error in words', async () => {
    const reply = vi.fn()
    const text = JSON.stringify({ id: 7, method: 'read_voxel', params: { vox: [99, 0, 0] } })
    await handleAgentMessage(
      { connection: 'c', text },
      appPropsWith([Object.assign(fakeNv(), { volumes: [], isLoaded: false })]),
      reply,
    )
    expect(JSON.parse(reply.mock.calls[0][0].text)).toMatchObject({
      id: 7,
      error: expect.stringContaining('No volume is loaded'),
    })
  })

  it('does not answer the acknowledgement of its greeting', async () => {
    const reply = vi.fn()
    const text = JSON.stringify({ welcome: { id: 'viewer-1' } })
    await handleAgentMessage({ connection: 'c', text }, appPropsWith([fakeNv()]), reply)
    expect(reply).not.toHaveBeenCalled()
  })
})
