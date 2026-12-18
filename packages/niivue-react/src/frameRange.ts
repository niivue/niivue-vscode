import type { NVImage } from '@niivue/niivue'
import { Signal, signal } from '@preact/signals'
import type { ExtendedNiivue } from './events'

// The frames of a 4D volume can differ by orders of magnitude (complex data,
// spectra), so the range NiiVue takes from frame 0 at load fits no other frame.
// A few very bright voxels (lipids in spectroscopic imaging) can also take the
// whole default 2 to 98 % range, so the share left out is adjustable. NiiVue's
// own recalculateCalMinMax bins the values into 1000 steps between min and max,
// which cannot resolve such a range; the percentiles here are exact.

/** Percent of voxels left out at each end by default, as in NiiVue's load range. */
export const DEFAULT_CLIP = 2

/** Voxels of a frame sorted at most; larger frames are sampled at a fixed stride. */
const MAX_SAMPLES = 1 << 20

const RGB_DATATYPES = new Set([128, 2304])

/** Per volume, bumped whenever its range is set here, so its open inputs re-read it. */
const versions = new WeakMap<object, Signal<number>>()

function versionOf(vol: object) {
  let v = versions.get(vol)
  if (!v) versions.set(vol, (v = signal(0)))
  return v
}

/** A number per volume object, so a replaced volume never passes for its predecessor. */
const ids = new WeakMap<object, number>()
let nextId = 0

export function volumeKey(vol: object | undefined) {
  if (!vol) return ''
  if (!ids.has(vol)) ids.set(vol, ++nextId)
  return String(ids.get(vol))
}

export function is4D(vol: { nFrame4D?: number; frameSource?: unknown }) {
  return (vol.nFrame4D ?? 1) > 1 || !!vol.frameSource
}

/** Volumes whose range follows the shown frame, with their clip. */
const followers = new WeakMap<object, number>()

/** A clip NiiVue accepts: 0 <= clip < 50. */
export function validClip(clip: number) {
  return Number.isFinite(clip) ? Math.min(Math.max(clip, 0), 49) : DEFAULT_CLIP
}

/**
 * The `clip` and `100 - clip` percentiles of the shown frame's nonzero voxels,
 * scaled like the display range. Null when the frame is not in `img` (streamed
 * or RGB volumes) or has no nonzero voxel.
 */
export function frameRange(vol: NVImage, clip: number): [number, number] | null {
  const { img, nVox3D: n3, hdr } = vol
  if (!img || !n3 || RGB_DATATYPES.has(hdr.datatypeCode)) return null
  // A frame-source volume holds only its shown frame.
  const start = (vol.frameSource ? 0 : (vol.frame4D ?? 0)) * n3
  if (start + n3 > img.length) return null
  // Odd, so the samples do not fall on one column of a power-of-two grid.
  const step = Math.ceil(n3 / MAX_SAMPLES) | 1
  const values = new Float64Array(Math.ceil(n3 / step))
  let n = 0
  for (let i = start; i < start + n3; i += step) {
    const v = img[i]
    if (v !== 0 && Number.isFinite(v)) values[n++] = v
  }
  if (n === 0) return null
  const sorted = values.subarray(0, n).sort()
  let lo = sorted[Math.floor((clip / 100) * (n - 1))]
  let hi = sorted[Math.ceil((1 - clip / 100) * (n - 1))]
  if (lo === hi) [lo, hi] = [sorted[0], sorted[n - 1]]
  // One nonzero value (a mask): NiiVue's range keeps the zeros in.
  if (lo === hi) return null
  const a = lo * hdr.scl_slope + hdr.scl_inter
  const b = hi * hdr.scl_slope + hdr.scl_inter
  return [Math.min(a, b), Math.max(a, b)]
}

/**
 * Set the volume's display range to the range of its shown frame, leaving out
 * `clip` percent of the nonzero voxels at each end.
 */
export async function rangeFromShownFrame(nv: ExtendedNiivue, layer: number, clip = DEFAULT_CLIP) {
  const vol = nv.volumes[layer]
  if (!vol) return
  const c = validClip(clip)
  const range = frameRange(vol, c)
  if (range) {
    await nv.setVolume(layer, { calMin: range[0], calMax: range[1] })
  } else {
    await nv.recalculateCalMinMax(layer, undefined, [c, 100 - c])
  }
  versionOf(vol).value++
}

/** The clip the volume follows its frames with, or undefined when it does not. */
export function followClip(nv: ExtendedNiivue, layer: number) {
  const vol = nv.volumes[layer]
  return vol ? followers.get(vol) : undefined
}

export function isFollowingFrame(nv: ExtendedNiivue, layer: number) {
  return followClip(nv, layer) !== undefined
}

/**
 * Key for the range inputs of `vol`: changes, and re-renders the caller, when
 * its range is set, and only then, so inputs of other volumes keep what is
 * being typed while a frame plays.
 */
export function rangeKey(vol: { calMin?: number; calMax?: number } | undefined) {
  if (!vol) return ''
  return `${vol.calMin}:${vol.calMax}:${versionOf(vol).value}`
}

/** Keep a 4D volume's display range on its shown frame; on also sets it now, 3D too. */
export async function setFollowFrame(
  nv: ExtendedNiivue,
  layer: number,
  on: boolean,
  clip = DEFAULT_CLIP,
) {
  const vol = nv.volumes[layer]
  if (!vol) return
  if (!on) {
    followers.delete(vol)
    return
  }
  if (is4D(vol)) followers.set(vol, validClip(clip))
  await rangeFromShownFrame(nv, layer, clip)
}

/** Call on every frame change of `volume`. */
export async function onFrameShown(nv: ExtendedNiivue, volume: NVImage) {
  const clip = followers.get(volume)
  if (clip === undefined) return
  const layer = nv.volumes.indexOf(volume)
  if (layer >= 0) await rangeFromShownFrame(nv, layer, clip)
}
