import { useSignal } from '@preact/signals'
import type { RefObject } from 'preact'
import { useEffect } from 'preact/hooks'
import type { ExtendedNiivue } from './events'

// Browsers keep a limited number of WebGL contexts per page and drop the oldest
// for a new one. The limit differs and cannot be queried, and the event does not
// say why a context was lost. A graphics failure hits every context, a dropped one
// leaves the others working, so a loss counts as dropped when many still work.
// Eight is the lowest default limit (Chromium on Android), not the limit itself.
const MANY_CONTEXTS = 8

// A graphics failure reaches the canvases one after the other.
const SETTLE_MS = 300

const workingCanvases = new Set<HTMLCanvasElement>()

/** Whether the browser dropped the graphics context of `nv` for a newer one. */
export function useDroppedContext(
  nv: ExtendedNiivue,
  canvasRef: RefObject<HTMLCanvasElement>,
) {
  const isDropped = useSignal(false)

  useEffect(() => {
    let canvas: HTMLCanvasElement | null = null
    let timer: ReturnType<typeof setTimeout> | undefined

    const onLost = () => {
      workingCanvases.delete(canvas!)
      timer = setTimeout(() => {
        isDropped.value = workingCanvases.size >= MANY_CONTEXTS
      }, SETTLE_MS)
    }
    const onRestored = () => {
      clearTimeout(timer)
      workingCanvases.add(canvas!)
      isDropped.value = false
    }
    const unwatch = () => {
      clearTimeout(timer)
      if (!canvas) return
      workingCanvases.delete(canvas)
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
    }
    const watch = (next: HTMLCanvasElement | null) => {
      if (!next || next === canvas) return
      unwatch()
      canvas = next
      canvas.addEventListener('webglcontextlost', onLost)
      canvas.addEventListener('webglcontextrestored', onRestored)
      onRestored()
    }

    // NiiVue swaps the canvas when it rebuilds its view.
    const onViewAttached = (e: CustomEvent<{ canvas: HTMLCanvasElement }>) =>
      watch(e.detail.canvas)

    watch(nv.canvas ?? canvasRef.current)
    nv.addEventListener('viewAttached', onViewAttached)
    return () => {
      nv.removeEventListener('viewAttached', onViewAttached)
      unwatch()
    }
  }, [nv])

  return isDropped
}

/**
 * Destroy `nv` and free its graphics context at once. NiiVue leaves the context to
 * garbage collection; until then it counts towards the limit, and opening an image
 * would drop another one although this one is closed.
 */
export function destroyWithContext(nv: ExtendedNiivue) {
  const canvas = nv.canvas
  nv.destroy()
  canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext()
}
