import type { ExtendedNiivue } from '@niivue/react'

/**
 * Take a NiiVue instance off its canvas, so that another GUI can attach it to
 * its own. NiiVue has no public counterpart to `attachToCanvas`: `destroy()`
 * ends the instance, and a second attach keeps the first view and its GPU
 * resources, which belong to the old canvas. Attaching also uploads nothing,
 * so what is loaded is sent to the next view once it is there.
 */
export async function releaseCanvas(nv: ExtendedNiivue): Promise<void> {
  // An attach in progress would finish on the canvas this GUI removes.
  await nv.attached
  if (!nv.canvas) {
    return
  }
  nv.view?.destroy()
  nv.view = null
  nv.model.clearAllGPUResources()
  nv.resizeObserver?.disconnect()
  nv.canvas = null
  nv.attached = null
  const upload = () => {
    nv.updateGLVolume().catch((error) => console.error('Upload after GUI change failed:', error))
  }
  nv.addEventListener('viewAttached', upload, { once: true })
}
