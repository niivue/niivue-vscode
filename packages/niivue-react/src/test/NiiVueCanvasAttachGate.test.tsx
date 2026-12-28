import { signal } from '@preact/signals'
import { cleanup, render, waitFor } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Regression test: a load starting before attachToCanvas settled hit a
// half-initialized view and threw in createBindGroup. See niivue/mono#61.

vi.mock('../dicom', () => ({ dicomToNifti: vi.fn() }))
vi.mock('@niivue/minc-loader', () => ({ mnc2nii: vi.fn() }))

const calls: string[] = []
let resolveAttach: () => void
let rejectAttach: (err: Error) => void

vi.mock('@niivue/niivue', () => {
  class NiiVueGPU {
    canvas: HTMLCanvasElement | null = null
    volumes: unknown[] = []
    meshes: unknown[] = []
    signals: unknown[] = []
    sliceType = 3
    attachToCanvas = vi.fn((canvas: HTMLCanvasElement) => {
      calls.push('attach:start')
      this.canvas = canvas
      return new Promise<void>((resolve, reject) => {
        resolveAttach = () => {
          calls.push('attach:done')
          resolve()
        }
        rejectAttach = (err: Error) => {
          calls.push('attach:failed')
          reject(err)
        }
      })
    })
    addEventListener = vi.fn()
    removeEventListener = vi.fn()
    addVolume = vi.fn(() => {
      calls.push('addVolume')
      this.volumes.push({})
      return Promise.resolve(undefined)
    })
    drawScene = vi.fn()
    createOnLocationChange = vi.fn()
  }
  return {
    __esModule: true,
    default: NiiVueGPU,
    SLICE_TYPE: { AXIAL: 0, CORONAL: 1, SAGITTAL: 2, MULTIPLANAR: 3, RENDER: 4 },
    DRAG_MODE: { none: 0, crosshair: 8 },
  }
})

// Import AFTER the mocks are registered.
import { NiiVueCanvas } from '../components/NiiVueCanvas'
import { ExtendedNiivue } from '../events'
import { openImage } from '../loading'
import { defaultSettings } from '../settings'

function mountCanvas(nv: any) {
  nv.onVolumeUpdated = vi.fn()
  const nvArray = signal<any[]>([nv])
  const sliceType = signal(3)
  const settings = signal({ ...defaultSettings })
  // .nrrd skips the NIfTI header peek; the buffer path still ends in addVolume.
  const body = { data: new ArrayBuffer(64), uri: 'volume.nrrd' }
  openImage(nv, body, { nvArray, sliceType, settings })
  render(
    <NiiVueCanvas
      nv={nv}
      width={100}
      height={100}
      nvArray={nvArray}
      sliceType={sliceType}
      settings={settings}
      {...({} as any)}
    />,
  )
  return nvArray
}

describe('NiiVueCanvas attach gate', () => {
  beforeEach(() => {
    calls.length = 0
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('does not call addVolume until attachToCanvas has resolved', async () => {
    const nv = new ExtendedNiivue({}) as any
    mountCanvas(nv)

    await waitFor(() => expect(calls).toContain('attach:start'))
    // Give the load effect every chance to run ahead of the attach promise.
    await new Promise((r) => setTimeout(r, 50))
    expect(calls).toEqual(['attach:start'])
    expect(nv.addVolume).not.toHaveBeenCalled()

    resolveAttach()
    await waitFor(() => expect(nv.addVolume).toHaveBeenCalled())
    expect(calls).toEqual(['attach:start', 'attach:done', 'addVolume'])
    expect(nv.loadError).toBe('')
  })

  // Headless CI has no GPU adapter, so attach always rejects there.
  it('still loads when attachToCanvas rejects, without reporting a load error', async () => {
    const nv = new ExtendedNiivue({}) as any
    mountCanvas(nv)

    await waitFor(() => expect(calls).toContain('attach:start'))
    rejectAttach(new Error('Failed to get WebGPU adapter'))

    await waitFor(() => expect(nv.addVolume).toHaveBeenCalled())
    expect(calls).toEqual(['attach:start', 'attach:failed', 'addVolume'])
    expect(nv.loadError).toBe('')
    expect(nv.isLoaded).toBe(true)
  })

  it('does not load into a tile closed while attaching', async () => {
    const nv = new ExtendedNiivue({}) as any
    const nvArray = mountCanvas(nv)

    await waitFor(() => expect(calls).toContain('attach:start'))
    nvArray.value = []
    resolveAttach()
    await new Promise((r) => setTimeout(r, 50))

    expect(nv.addVolume).not.toHaveBeenCalled()
    expect(nv.isLoaded).toBe(false)
    expect(nv.loadError).toBe('')
  })

  it('listens to frame changes once, also when attached again', async () => {
    const nv = new ExtendedNiivue({}) as any
    for (let i = 0; i < 2; i++) {
      nv.canvas = null
      mountCanvas(nv)
      await waitFor(() => expect(nv.attachToCanvas).toHaveBeenCalledTimes(i + 1))
      resolveAttach()
      await nv.attached
      cleanup()
    }
    const added = nv.addEventListener.mock.calls.filter(
      ([type]: [string]) => type === 'frameChange',
    )
    expect(added).toHaveLength(2)
    expect(added[0][1]).toBe(added[1][1]) // which an EventTarget keeps once
  })
})
