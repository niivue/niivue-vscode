import { ServerConnection } from '@jupyterlab/services'
import { createSlideView, NVSlide } from '@niivue/niivue'
import { attachSlideChannelPanel, attachSlidePlaneControl } from '@niivue/niivue/uikit'
import { openTiffSource } from './tiff'

export function slideStatus(slide: NVSlide): string {
  if (slide.stats.failures) {
    return 'Some tiles failed to load. Reopen the image to retry.'
  }
  if (slide.lastVisibleTiles?.capped) {
    return 'Only the center is visible. Zoom in and pan to inspect the edges.'
  }
  return 'Drag to pan · Scroll to zoom'
}

export async function showSlide(
  node: HTMLElement,
  path: string,
  settings: ServerConnection.ISettings,
  signal: AbortSignal,
): Promise<void> {
  const source = await openTiffSource(path, settings, signal)
  if (signal.aborted) {
    source.dispose()
    return
  }
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-label', path)
  const controls = document.createElement('div')
  controls.className = 'jp-NiivueWidget-controls'
  const planes = document.createElement('div')
  const channels = document.createElement('div')
  const fit = document.createElement('button')
  fit.textContent = 'Fit image'
  const info = document.createElement('span')
  info.setAttribute('role', 'status')
  controls.append(fit, info, planes, channels)
  node.replaceChildren(controls, canvas)

  let slide: NVSlide
  try {
    slide = NVSlide.fromSource(source, { maxConcurrentLoads: 4, maxCacheBytes: 64 * 1024 ** 2 })
  } catch (error) {
    source.dispose()
    throw error
  }
  const view = await createSlideView(canvas, {
    slide,
    overlayStyle: { isRulerVisible: true },
    onRender: () => {
      const message = slideStatus(slide)
      if (info.textContent !== message) {
        info.classList.toggle('jp-mod-error', !!slide.stats.failures)
        info.textContent = message
      }
    },
  }).catch((error) => {
    slide.dispose()
    throw error
  })
  if (signal.aborted) {
    view.destroy()
    return
  }
  fit.onclick = () => view.fit()
  const removePlanes = attachSlidePlaneControl(view, planes)
  const removeChannels = attachSlideChannelPanel(view, channels)
  signal.addEventListener(
    'abort',
    () => {
      removePlanes()
      removeChannels()
      view.destroy()
    },
    { once: true },
  )
}
