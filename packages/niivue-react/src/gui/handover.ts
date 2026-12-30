import type { Scenes } from '@niivue/viewer-gui'
import type { AppProps } from '../components/AppProps'
import type { ExtendedNiivue } from '../events'

/**
 * Take a NiiVue instance off its canvas, so that another GUI can attach it to
 * its own. NiiVue has no public counterpart to `attachToCanvas`: `destroy()`
 * ends the instance, and a second attach keeps the first view and its GPU
 * resources, which belong to the old canvas. Attaching also leaves out the
 * drawing, so what is loaded is sent to the next view once it is there.
 */
export async function releaseCanvas(nv: ExtendedNiivue): Promise<void> {
  // An attach in progress would finish on the canvas this GUI removes.
  await nv.attached
  if (!nv.canvas) {
    return
  }
  nv.cancelPendingFrame()
  // What cannot be freed, as after a lost context, must not hold the image back.
  for (const free of [() => nv.view?.destroy(), () => nv.model.clearAllGPUResources()]) {
    try {
      free()
    } catch (error) {
      console.error('Freeing GPU resources failed:', error)
    }
  }
  nv.view = null
  nv.resizeObserver?.disconnect()
  nv._dprMediaQuery?.mql.removeEventListener('change', nv._dprMediaQuery.handler)
  nv._dprMediaQuery = null
  // Those of the canvas go with it; the next attach adds these again.
  for (const name of ['keydown', 'paste']) {
    const listener = nv._eventListeners[name]
    if (listener) {
      window.removeEventListener(name, listener)
      nv._eventListeners[name] = null
    }
  }
  nv.canvas = null
  nv.attached = null
  uploadOnAttach(nv)
}

/**
 * Take the scenes out of the app for another GUI. `removePage` removes the app
 * from the page while they are still in its list: a tile destroys an instance
 * that left it.
 */
export async function takeScenes(
  { nvArray, selection }: AppProps,
  removePage: () => void | Promise<void>,
): Promise<Scenes<ExtendedNiivue>> {
  const released = new Set<ExtendedNiivue>()
  const release = async (nv: ExtendedNiivue) => {
    await nv.loaded
    await releaseCanvas(nv)
    released.add(nv)
  }
  const waiting = () => nvArray.value.filter((nv) => !released.has(nv))
  // The app's messages can open more meanwhile.
  while (waiting().length > 0) {
    await Promise.all(waiting().map(release))
  }
  await removePage()
  const viewers = nvArray.value.filter((nv) => released.has(nv))
  const active = Math.max(0, viewers.indexOf(nvArray.value[selection.value[0] ?? 0]!))
  nvArray.value = waiting()
  return { viewers, active }
}

/** Send what is loaded, the drawing included, to the GPU once `nv` has a canvas. */
export function uploadOnAttach(nv: ExtendedNiivue): void {
  const upload = async () => {
    try {
      await nv.updateGLVolume()
      if (nv.drawingVolume) {
        nv.refreshDrawing()
      }
    } catch (error) {
      console.error('Upload after GUI change failed:', error)
    }
  }
  nv.addEventListener('viewAttached', upload, { once: true })
}
