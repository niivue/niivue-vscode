import { describe, expect, it, vi } from 'vitest'

vi.mock('@niivue/niivue', () => ({
  __esModule: true,
  default: class {},
  SLICE_TYPE: { AXIAL: 0, CORONAL: 1, SAGITTAL: 2, MULTIPLANAR: 3, RENDER: 4 },
  DRAG_MODE: { none: 0, crosshair: 8 },
}))

import { syncMrsiSignals } from '../events'

const mrsMeta = { nPoints: 64, nTransients: 1, dwell: 0.0005, spectrometerFreq: 123.2, nucleus: '1H' }
const mrsiVolume = (id: string) => ({ id, complexFID: new Float32Array(2), mrsMeta })

function fakeNv(volumes: unknown[], signals: Array<{ attachedToId?: string }> = []) {
  const nv = {
    volumes,
    signals,
    addMrsiSignal: vi.fn(),
    removeSignal: vi.fn((i: number) => signals.splice(i, 1)),
  }
  return nv as any
}

describe('syncMrsiSignals', () => {
  it('adds a spectrum signal for each complex NIfTI-MRS volume only', () => {
    const nv = fakeNv([{ id: 'anat' }, mrsiVolume('mrsi')])
    syncMrsiSignals(nv)
    expect(nv.addMrsiSignal).toHaveBeenCalledTimes(1)
    expect(nv.addMrsiSignal).toHaveBeenCalledWith('mrsi')
  })

  it('does not add a second signal for a volume that already has one', () => {
    const nv = fakeNv([mrsiVolume('mrsi')], [{ attachedToId: 'mrsi' }])
    syncMrsiSignals(nv)
    expect(nv.addMrsiSignal).not.toHaveBeenCalled()
  })

  it('removes the signal of a volume that is gone and keeps other signals', () => {
    const nv = fakeNv([{ id: 'anat' }], [{}, { attachedToId: 'mrsi' }])
    syncMrsiSignals(nv)
    expect(nv.removeSignal).toHaveBeenCalledWith(1)
    expect(nv.signals).toEqual([{}])
  })
})
