import { Signal, useSignal } from '@preact/signals'
import { ExtendedNiivue } from '../events'
import {
  DEFAULT_CLIP,
  followClip,
  is4D,
  isFollowingFrame,
  rangeFromShownFrame,
  setFollowFrame,
  validClip,
  volumeKey,
} from '../frameRange'

interface FrameRangeProps {
  nvArraySelected: Signal<ExtendedNiivue[]>
  layer: number
}

/** Remount on a new layer, canvas or volume: the state is read from them at mount. */
export function frameRangeKey(nvs: ExtendedNiivue[], layer: number) {
  return `${layer}|${nvs.map((nv) => `${nv.key}:${volumeKey(nv.volumes?.[layer])}`).join(',')}`
}

/** Display range from the shown frame, once or on every frame change. */
export const FrameRange = ({ nvArraySelected, layer }: FrameRangeProps) => {
  const nvs = nvArraySelected.value
  const followed = nvs.find((nv) => isFollowingFrame(nv, layer))
  const following = useSignal(!!followed)
  const clip = useSignal(followed ? followClip(followed, layer)! : DEFAULT_CLIP)
  const volumes = nvs.map((nv) => nv.volumes?.[layer]).filter((v) => !!v)
  if (volumes.length === 0) return null
  const any4D = volumes.some(is4D)

  const auto = () =>
    nvArraySelected.value.forEach((nv) => rangeFromShownFrame(nv, layer, clip.value))
  const setFollow = (on: boolean) => {
    following.value = on
    nvArraySelected.value.forEach((nv) => setFollowFrame(nv, layer, on, clip.value))
  }
  const changeClip = (e: any) => {
    clip.value = validClip(parseFloat(e.target.value))
    e.target.value = String(clip.value)
    if (following.value) setFollow(true)
    else auto()
  }

  return (
    <div className="px-2">
      <button
        className="bg-gray-600 border-2 border-gray-600 rounded-md px-2"
        title="Set Min and Max from the voxels of the shown frame"
        onClick={auto}
      >
        Auto
      </button>
      <label className="px-2" title="Percent of the voxels left out at each end">
        Clip{' '}
        <input
          className="border-2 border-gray-600 rounded-md bg-gray-700 h-6 w-14"
          type="number"
          min="0"
          max="49"
          defaultValue={String(clip.value)}
          onChange={changeClip}
        />{' '}
        %
      </label>
      {any4D && (
        <label title="Set Min and Max again on every frame change">
          <input
            type="checkbox"
            checked={following.value}
            onChange={() => setFollow(!following.value)}
          />{' '}
          Every frame
        </label>
      )}
    </div>
  )
}
