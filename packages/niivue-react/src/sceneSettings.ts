import type NiiVue from '@niivue/niivue'
import { SLICE_TYPE } from '@niivue/niivue'
import { batch } from '@preact/signals'
import type { AppProps } from './components/AppProps'
import type { ExtendedNiivue } from './events'
import type { NiiVueSettings } from './settings'

/** Show or hide the crosshair; one that is already shown keeps its width. */
export function showCrosshair(nv: NiiVue, isShown: boolean): void {
  if (nv.crosshairWidth > 0 !== isShown) {
    nv.crosshairWidth = Number(isShown)
  }
}

/**
 * The view a tile shows for the app's `sliceType`. NiiVue 1.0 also cuts 2D
 * slices through meshes; for a tile of meshes only, "Multiplanar + Render"
 * shows just the render.
 */
export function tileSliceType(nv: NiiVue, sliceType: number): number {
  const isMeshesOnly = nv.volumes.length === 0 && nv.meshes.length > 0
  return isMeshesOnly && sliceType === SLICE_TYPE.MULTIPLANAR ? SLICE_TYPE.RENDER : sliceType
}

type SharedView = Pick<AppProps, 'sliceType' | 'settings'>

/** How the app's settings read from the properties of an instance. */
const SETTING_OF: Record<string, (nv: NiiVue) => Partial<NiiVueSettings>> = {
  volumeIsNearestInterpolation: (nv) => ({ interpolation: !nv.volumeIsNearestInterpolation }),
  crosshairWidth: (nv) => ({ showCrosshairs: nv.crosshairWidth > 0 }),
  isRadiological: (nv) => ({ radiologicalConvention: nv.isRadiological }),
  isColorbarVisible: (nv) => ({ colorbar: nv.isColorbarVisible }),
}

function adoptSliceType(nv: NiiVue, { sliceType }: SharedView) {
  if (nv.sliceType !== tileSliceType(nv, sliceType.peek())) {
    sliceType.value = nv.sliceType
    nv.sliceType = tileSliceType(nv, nv.sliceType)
  }
}

/**
 * Make the view and settings of the scene document just loaded into `nv` those
 * of the app, which keeps one set for all tiles and would overwrite them. A
 * document omits what is at NiiVue's default, and loading it resets that, so a
 * missing value counts as NiiVue's default and not as the app's setting.
 */
export function adoptSceneSettings(nv: NiiVue, shared: SharedView): void {
  batch(() => {
    adoptSliceType(nv, shared)
    const saved = Object.values(SETTING_OF).map((read) => read(nv))
    shared.settings.value = Object.assign({}, shared.settings.peek(), ...saved)
  })
}

/**
 * Take over what is set on a loaded `nv` from outside the app, one property at
 * a time: the app writes its own settings one after the other, so the rest may
 * be out of date. Returns how to stop.
 */
export function followInstance(nv: ExtendedNiivue, shared: SharedView): () => void {
  const onChange = (e: CustomEvent<{ property: string }>) => {
    if (!nv.isLoaded || nv.documentData) {
      return // a document is taken over once it is complete
    }
    const { property } = e.detail
    if (property === 'sliceType') {
      adoptSliceType(nv, shared)
      return
    }
    const { settings } = shared
    for (const [key, value] of Object.entries(SETTING_OF[property]?.(nv) ?? {})) {
      if (settings.peek()[key as keyof NiiVueSettings] !== value) {
        settings.value = { ...settings.peek(), [key]: value }
      }
    }
  }
  nv.addEventListener('change', onChange)
  return () => nv.removeEventListener('change', onChange)
}
