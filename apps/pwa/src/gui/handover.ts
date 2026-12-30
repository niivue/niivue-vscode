import type { ExtendedNiivue } from '@niivue/react'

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
  nv.view?.destroy()
  nv.view = null
  nv.model.clearAllGPUResources()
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
