import type NiiVue from '@niivue/niivue'
import { SLICE_TYPE } from '@niivue/niivue'
import type { AppProps } from './components/AppProps'

/** Show or hide the crosshair; one that is already shown keeps its width. */
export function showCrosshair(nv: NiiVue, isShown: boolean): void {
  if (nv.crosshairWidth > 0 !== isShown) {
    nv.crosshairWidth = Number(isShown)
  }
}

/**
 * Make the view and settings of the scene document just loaded into `nv` those
 * of the app, which keeps one set for all tiles and would overwrite them. A
 * document omits what is at NiiVue's default, and loading it resets that, so a
 * missing value counts as NiiVue's default and not as the app's setting.
 */
export function adoptSceneSettings(
  nv: NiiVue,
  { sliceType, settings }: Pick<AppProps, 'sliceType' | 'settings'>,
): void {
  // Surfaces alone show Multiplanar + Render as the render.
  const isMeshRender = nv.volumes.length === 0 && nv.sliceType === SLICE_TYPE.RENDER
  sliceType.value = isMeshRender ? SLICE_TYPE.MULTIPLANAR : nv.sliceType
  settings.value = {
    ...settings.value,
    interpolation: !nv.volumeIsNearestInterpolation,
    showCrosshairs: nv.crosshairWidth > 0,
    radiologicalConvention: nv.isRadiological,
    colorbar: nv.isColorbarVisible,
  }
}
