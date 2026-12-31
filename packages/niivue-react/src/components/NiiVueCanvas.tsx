import type { NVEventMap } from '@niivue/niivue'
import { useEffect, useRef } from 'preact/hooks'
import { attachWithBackend } from '../backend'
import { useDroppedContext } from '../droppedContext'
import { ExtendedNiivue } from '../events'
import { onFrameShown } from '../frameRange'
import { followInstance, showCrosshair, tileSliceType } from '../sceneSettings'
import { AppProps } from './AppProps'

export interface NiiVueCanvasProps {
  nv: ExtendedNiivue
  width: number
  height: number
}

// One function for all, so that attaching an instance again does not add it twice.
const onFrameChange = (e: CustomEvent<NVEventMap['frameChange']>) => {
  const nv = e.currentTarget as ExtendedNiivue
  nv.onFrameUpdate(e.detail.frame)
  onFrameShown(nv, e.detail.volume)
}

export const NiiVueCanvas = ({
  nv,
  width,
  height,
  nvArray,
  sliceType,
  settings,
}: AppProps & NiiVueCanvasProps) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const isDropped = useDroppedContext(nv, canvasRef)

  useEffect(() => {
    if (!canvasRef.current || nv.canvas) {
      return
    }
    // v1: attachToCanvas is async (returns a Promise). Wire the native
    // 'frameChange' event to onFrameUpdate once attached - this replaces the old
    // ExtendedNiivue.setFrame4D override and fires for every frame change.
    // Loads wait for it: nv.view exists before the GPU is initialized, and a load
    // landing mid-init throws. Settles rather than rejects, so a machine with no
    // usable GPU still loads (just without reaching the GPU).
    nv.attached = attachWithBackend(nv, canvasRef.current)
      .then(() => {
        nv.addEventListener('frameChange', onFrameChange)
      })
      .catch((error) => {
        const backend = nv.opts?.backend ?? 'webgl2'
        const hint =
          backend === 'webgpu'
            ? ['Retry with ?backend=webgl2 if this browser advertises WebGPU but cannot render.']
            : []
        console.error(`attachToCanvas failed on ${backend}.`, ...hint, error)
      })
    nv.attached.then(nv.allowLoading)
  }, [canvasRef.current])

  // Read on every render: nv is no signal, and a finished load shows in nvArray.
  const view = sliceType.value
  void nvArray.value
  if (nv.isLoaded && (nv.volumes.length > 0 || nv.meshes.length > 0)) {
    nv.sliceType = tileSliceType(nv, view)
  }

  useEffect(() => followInstance(nv, { sliceType, settings }), [nv])

  useEffect(() => {
    nv.drawScene()
  }, [height, width]) // avoids black images

  useEffect(() => {
    // A document that is loading brings its own settings.
    if (!nv.canvas || nv.documentData) {
      return
    }
    // Apply settings reactively
    nv.volumeIsNearestInterpolation = !settings.value.interpolation
    try {
      showCrosshair(nv, settings.value.showCrosshairs)
    } catch (e) {
      console.warn('Failed to set crosshair width', e)
    }
    nv.isRadiological = settings.value.radiologicalConvention
    nv.isColorbarVisible = settings.value.colorbar
    nv.drawScene()
  }, [settings.value, nv.canvas])

  return (
    <div
      className={`relative${isDropped.value ? ' nv-canvas-dropped' : ''}`}
      style={{
        width: `${width}px`,
        height: `${height}px`,
      }}
    >
      <canvas
        ref={canvasRef}
        width={width}
        height={height}
        className="absolute inset-0 w-full h-full object-contain"
      ></canvas>
      {isDropped.value && (
        <div className="nv-dropped" role="alert">
          <div className="nv-dropped-title">Too many images open</div>
          <div>
            The browser shows only a limited number of images at once and dropped this one. Close
            some of the images that still show, then open this one again.
          </div>
        </div>
      )}
    </div>
  )
}
