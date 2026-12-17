import { signal } from '@preact/signals'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { frameRangeKey } from '../components/FrameRange'
import { ScalingBox } from '../components/ScalingBox'
import {
  followClip,
  frameRange,
  isFollowingFrame,
  onFrameShown,
  rangeFromShownFrame,
  rangeKey,
  setFollowFrame,
  volumeKey,
} from '../frameRange'

vi.mock('@niivue/niivue', () => ({
  SLICE_TYPE: { AXIAL: 0, CORONAL: 1, SAGITTAL: 2, MULTIPLANAR: 3, RENDER: 4 },
}))

afterEach(cleanup)

const N3 = 100

// Frame 0: 1..100. Frame 1: 90 voxels 0.01..0.9 and 10 at 1000, the few bright
// voxels that take a binned range. Frame 2: -50..49.
function frames() {
  const img = new Float32Array(3 * N3)
  for (let i = 0; i < N3; i++) {
    img[i] = i + 1
    img[N3 + i] = i < 90 ? (i + 1) / 100 : 1000
    img[2 * N3 + i] = i - 50
  }
  return img
}

function makeVolume(nFrame4D = 3, extra: Record<string, unknown> = {}) {
  return {
    id: 'vol-a',
    img: frames(),
    nVox3D: N3,
    hdr: { datatypeCode: 16, scl_slope: 1, scl_inter: 0 },
    calMin: 0,
    calMax: 5000,
    opacity: 1,
    colormap: 'gray',
    nFrame4D,
    frame4D: 0,
    ...extra,
  }
}

let nextKey = 0

function makeNv(nFrame4D = 3) {
  const nv: any = {
    key: ++nextKey,
    volumes: [makeVolume(nFrame4D)],
    meshes: [],
    colormapNames: vi.fn(() => ['gray']),
    setVolume: vi.fn(async (layer: number, opts: any) => Object.assign(nv.volumes[layer], opts)),
    recalculateCalMinMax: vi.fn(async () => {}),
  }
  return nv
}

const rangeOf = (nv: any, layer = 0) => [nv.volumes[layer].calMin, nv.volumes[layer].calMax]

function showFrame(nv: any, frame: number) {
  nv.volumes[0].frame4D = frame
  return onFrameShown(nv, nv.volumes[0])
}

describe('frameRange', () => {
  it('takes exact percentiles of the shown frame', () => {
    const vol: any = makeVolume()
    expect(frameRange(vol, 2)).toEqual([2, 99])
    vol.frame4D = 1
    const [lo, hi] = frameRange(vol, 15)!
    expect(lo).toBeCloseTo(0.15)
    expect(hi).toBeCloseTo(0.86)
  })

  it('leaves zeros and non-finite voxels out', () => {
    const vol: any = makeVolume()
    vol.frame4D = 2
    vol.img[2 * N3 + 1] = NaN
    // -50, -48..-1, 1..49: 98 values.
    expect(frameRange(vol, 0)).toEqual([-50, 49])
  })

  it('applies the scaling, swapping ends for a negative slope', () => {
    const vol: any = makeVolume()
    vol.hdr = { datatypeCode: 16, scl_slope: -2, scl_inter: 10 }
    expect(frameRange(vol, 0)).toEqual([-190, 8])
  })

  it('reads a frame-source volume at its start', () => {
    const vol: any = makeVolume(1, { frame4D: 2, frameSource: { frame: 2 } })
    expect(frameRange(vol, 0)).toEqual([1, 100])
  })

  it('gives up on RGB, missing or empty frames', () => {
    expect(frameRange(makeVolume(3, { hdr: { datatypeCode: 128 } }) as any, 2)).toBeNull()
    expect(frameRange(makeVolume(3, { img: null }) as any, 2)).toBeNull()
    expect(frameRange(makeVolume(3, { frame4D: 3 }) as any, 2)).toBeNull()
    expect(frameRange(makeVolume(1, { img: new Float32Array(N3) }) as any, 2)).toBeNull()
  })

  it('samples large frames off the power-of-two grid', () => {
    const n3 = 1 << 21
    const img = new Float32Array(n3).map((_, i) => (i % 2 ? 1000 : 1))
    expect(frameRange(makeVolume(1, { img, nVox3D: n3 }) as any, 0)).toEqual([1, 1000])
  })

  it('leaves a mask to NiiVue, whose range keeps the zeros', () => {
    const img = new Float32Array(N3)
    img.fill(1, 0, 40)
    expect(frameRange(makeVolume(1, { img }) as any, 2)).toBeNull()
  })

  it('widens to min and max when the percentiles meet', () => {
    const img = new Float32Array(N3).fill(3)
    img[0] = 1
    img[1] = 7
    expect(frameRange(makeVolume(1, { img }) as any, 10)).toEqual([1, 7])
  })
})

describe('frame range of a viewer', () => {
  it('sets the range of the shown frame and tells open inputs', async () => {
    const nv = makeNv()
    nv.volumes[0].frame4D = 2
    const key = rangeKey(nv.volumes[0])
    await rangeFromShownFrame(nv, 0, 0)
    expect(rangeOf(nv)).toEqual([-50, 49])
    expect(rangeKey(nv.volumes[0])).not.toBe(key)
  })

  it("falls back to NiiVue's range when the frame is not in memory", async () => {
    const nv = makeNv()
    nv.volumes[0].img = null
    await rangeFromShownFrame(nv, 0, 10)
    expect(nv.recalculateCalMinMax).toHaveBeenCalledWith(0, undefined, [10, 90])
    expect(nv.setVolume).not.toHaveBeenCalled()
  })

  it('keeps the clip within what NiiVue accepts', async () => {
    const nv = makeNv()
    nv.volumes[0].img = null
    await rangeFromShownFrame(nv, 0, 80)
    expect(nv.recalculateCalMinMax).toHaveBeenCalledWith(0, undefined, [49, 51])
  })

  it('ignores a layer that does not exist', async () => {
    const nv = makeNv()
    await rangeFromShownFrame(nv, 3)
    expect(nv.setVolume).not.toHaveBeenCalled()
    expect(nv.recalculateCalMinMax).not.toHaveBeenCalled()
  })

  it('leaves the range alone on frame changes until asked to follow', async () => {
    const nv = makeNv()
    await showFrame(nv, 1)
    expect(nv.setVolume).not.toHaveBeenCalled()
    expect(nv.volumes[0].calMax).toBe(5000)
  })

  it('follows the frame with its clip once on, and stops when off', async () => {
    const nv = makeNv()
    await setFollowFrame(nv, 0, true, 0)
    expect(isFollowingFrame(nv, 0)).toBe(true)
    expect(rangeOf(nv)).toEqual([1, 100])
    await showFrame(nv, 2)
    expect(rangeOf(nv)).toEqual([-50, 49])

    await setFollowFrame(nv, 0, false)
    expect(isFollowingFrame(nv, 0)).toBe(false)
    await showFrame(nv, 0)
    expect(rangeOf(nv)).toEqual([-50, 49])
  })

  it('remembers the clip it follows with', async () => {
    const nv = makeNv()
    expect(followClip(nv, 0)).toBeUndefined()
    await setFollowFrame(nv, 0, true, 80)
    expect(followClip(nv, 0)).toBe(49)
  })

  it('does not follow a volume that replaced a followed one', async () => {
    const nv = makeNv()
    await setFollowFrame(nv, 0, true)
    nv.volumes[0] = makeVolume()
    expect(isFollowingFrame(nv, 0)).toBe(false)
  })

  it('keys range inputs by the range of their volume', async () => {
    const nv = makeNv()
    const other: any = makeVolume()
    const key = rangeKey(other)
    await rangeFromShownFrame(nv, 0)
    expect(rangeKey(other)).toBe(key)
    const mine = rangeKey(nv.volumes[0])
    expect(mine).toMatch(/^2:99:/)
    // Auto again gives the same range but must still reset typed drafts.
    await rangeFromShownFrame(nv, 0)
    expect(rangeKey(nv.volumes[0])).not.toBe(mine)
  })

  it('sets the range of a 3D volume once but does not follow it', async () => {
    const nv = makeNv(1)
    await setFollowFrame(nv, 0, true)
    expect(isFollowingFrame(nv, 0)).toBe(false)
    expect(rangeOf(nv)).toEqual([2, 99])
  })

  it('keys the controls by every selected canvas and volume object', () => {
    const a = makeNv()
    const b = makeNv()
    const c = makeNv()
    const key = frameRangeKey([a, b], 0)
    expect(frameRangeKey([a, b], 0)).toBe(key)
    expect(frameRangeKey([a, c], 0)).not.toBe(key)
    expect(frameRangeKey([a, b], 1)).not.toBe(key)
    // No volume at layer 1: the canvases alone tell the selections apart.
    expect(frameRangeKey([a, b], 1)).not.toBe(frameRangeKey([a, c], 1))
    b.volumes[0] = { ...b.volumes[0] }
    expect(frameRangeKey([a, b], 0)).not.toBe(key)
    expect(volumeKey(undefined)).toBe('')
  })

  it('follows the volume, not its layer index', async () => {
    const nv = makeNv()
    await setFollowFrame(nv, 0, true, 0)
    nv.volumes.unshift({ ...makeVolume(1), id: 'vol-b' })
    nv.volumes[1].frame4D = 2
    await onFrameShown(nv, nv.volumes[1])
    expect(nv.setVolume).toHaveBeenLastCalledWith(1, { calMin: -50, calMax: 49 })
  })
})

describe('ScalingBox frame range controls', () => {
  const renderBox = (nvs: any[]) =>
    render(
      <ScalingBox
        nvArraySelected={signal(nvs)}
        selectedOverlayNumber={signal(0)}
        overlayMenu={signal(true)}
      />,
    )
  const minMax = (container: Element) =>
    ([...container.querySelectorAll('input[type=number]')] as HTMLInputElement[])
      .slice(0, 2)
      .map((i) => i.value)

  it('sets every selected canvas to its shown frame and refreshes Min and Max', async () => {
    const a = makeNv()
    const b = makeNv()
    b.volumes[0].frame4D = 2
    const { getByText, container } = renderBox([a, b])
    fireEvent.click(getByText('Auto'))
    await waitFor(() => expect(minMax(container)).toEqual(['2.0', '99']))
    expect(rangeOf(b)).toEqual([-49, 48])
  })

  it('applies a new clip at once', async () => {
    const nv = makeNv()
    nv.volumes[0].frame4D = 1
    const { getByLabelText, container } = renderBox([nv])
    fireEvent.change(getByLabelText(/Clip/), { target: { value: '15' } })
    await waitFor(() => expect(minMax(container)).toEqual(['0.15', '0.86']))
  })

  it('offers Every frame for 4D volumes only', () => {
    const { queryByLabelText, unmount } = renderBox([makeNv(1)])
    expect(queryByLabelText('Every frame')).toBeNull()
    unmount()
    expect(renderBox([makeNv(3)]).queryByLabelText('Every frame')).not.toBeNull()
  })

  it('offers Every frame when any selected canvas is 4D', () => {
    const { queryByLabelText } = renderBox([makeNv(1), makeNv(3)])
    expect(queryByLabelText('Every frame')).not.toBeNull()
  })

  it('shows the clip a followed volume uses when reopened', async () => {
    const nv = makeNv()
    await setFollowFrame(nv, 0, true, 15)
    const { getByLabelText } = renderBox([nv])
    expect((getByLabelText(/Clip/) as HTMLInputElement).value).toBe('15')
    expect((getByLabelText('Every frame') as HTMLInputElement).checked).toBe(true)
  })

  it('turns following on for every selected canvas', async () => {
    const a = makeNv()
    const b = makeNv()
    const { getByLabelText } = renderBox([a, b])
    fireEvent.click(getByLabelText('Every frame'))
    await waitFor(() => expect(isFollowingFrame(b, 0)).toBe(true))
    expect(isFollowingFrame(a, 0)).toBe(true)
  })
})
