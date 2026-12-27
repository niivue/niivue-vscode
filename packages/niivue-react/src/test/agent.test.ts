import { signal } from '@preact/signals'
import { describe, expect, it, vi } from 'vitest'
import { agentHandlers, handleAgentMessage } from '../agent'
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

function appPropsWith(nvs: unknown[], selection: number[] = []): AppProps {
  return {
    nvArray: signal(nvs),
    selection: signal(selection),
    sliceType: signal(3),
    settings: signal(defaultSettings),
  } as unknown as AppProps
}

describe('read_voxel', () => {
  it('reads a voxel and leaves the crosshair there', async () => {
    const nv = fakeNv()
    const { read_voxel } = agentHandlers(appPropsWith([nv]))
    expect(read_voxel({ vox: [1, 2, 3] })).toEqual({
      vox: [1, 2, 3],
      mm: [2, 4, 6],
      values: [{ name: 'brain.nii', value: 321, vox: [1, 2, 3] }],
    })
    expect(nv.crosshair).toEqual([1, 2, 3])
    expect(read_voxel({})).toMatchObject({ vox: [1, 2, 3] })
  })

  it('reads a point in millimetres', () => {
    const { read_voxel } = agentHandlers(appPropsWith([fakeNv()]))
    expect(read_voxel({ mm: [2, 4, 6] })).toMatchObject({ vox: [1, 2, 3] })
  })

  it.each([{ vox: [10, 0, 0] }, { vox: [0, -1, 0] }, { mm: [0, 0, 20] }])(
    'refuses %o, outside the volume, rather than reading the edge',
    (params) => {
      const nv = fakeNv()
      const { read_voxel } = agentHandlers(appPropsWith([nv]))
      expect(() => read_voxel(params)).toThrow('Outside the volume, which has 10 x 10 x 10 voxels.')
      expect(nv.crosshair).toEqual([5, 5, 5])
    },
  )

  it('does not report a value where an overlay has no voxel', () => {
    const nv = fakeNv()
    nv.volumes.push({ id: 'o', name: 'lesion.nii', dimsRAS: [3, 4, 4, 4] })
    nv.overlayValues = [{ id: 'o', name: 'lesion.nii', value: 0, vox: [4, 0, 0] }]
    expect(agentHandlers(appPropsWith([nv])).read_voxel({ vox: [8, 0, 0] })).toMatchObject({
      values: [{ value: 8 }, { name: 'lesion.nii', value: null, outside: true }],
    })
  })

  it('reads the selected tile', () => {
    const [first, second] = [fakeNv(), fakeNv()]
    agentHandlers(appPropsWith([first, second], [1])).read_voxel({ vox: [0, 0, 0] })
    expect(first.crosshair).toEqual([5, 5, 5])
    expect(second.crosshair).toEqual([0, 0, 0])
  })
})

describe('set_view', () => {
  it('changes the view state of the app, which would otherwise undo it', async () => {
    const appProps = appPropsWith([
      Object.assign(fakeNv(), { multiplanarType: 0, showRender: 0, mosaicString: '' }),
    ])
    await agentHandlers(appProps).set_view({ slice: 'axial', colorbar: true })
    expect(appProps.sliceType.value).toBe(0)
    expect(appProps.settings.value.colorbar).toBe(true)
    expect(appProps.settings.value.interpolation).toBe(defaultSettings.interpolation)
  })
})

describe('wait_until_loaded', () => {
  it('fails when no file could be read', async () => {
    const nv = Object.assign(fakeNv(), { isLoaded: false })
    const wait = agentHandlers(appPropsWith([nv])).wait_until_loaded({}) as Promise<unknown>
    const settled = vi.fn()
    wait.then(settled, settled)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(settled).not.toHaveBeenCalled()
    nv.loadError = 'The file could not be read'
    await expect(wait).rejects.toThrow('The file could not be read')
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
