import { ServerConnection } from '@jupyterlab/services'
import { createSlideView, NVSlide } from '@niivue/niivue'
import { attachSlideChannelPanel, attachSlidePlaneControl } from '@niivue/niivue/uikit'
import { openTiffSource } from './tiff'

const TILES_FAILED = 'Some tiles failed to load. Retrying.'

/** The keys of tiles whose last load failed. NiiVue retries them by itself. */
export function trackFailedTiles(slide: NVSlide): Set<string> {
  const failed = new Set<string>()
  slide.addEventListener('tileerror', (event) => {
    failed.add((event as CustomEvent<{ key: string }>).detail.key)
  })
  return failed
}

// A cached tile lacks the channels that were hidden when it was loaded.
function isLoaded(slide: NVSlide, key: string): boolean {
  const tile = slide.cachedTile(key)
  return (
    !!tile &&
    slide.channels.every(({ visible }, i) => !visible || (tile.channels?.includes(i) ?? true))
  )
}

export function slideStatus(slide: NVSlide, failed: Set<string>): string {
  const visible = slide.lastVisibleTiles?.tiles ?? []
  for (const { key } of visible) {
    if (failed.has(key) && isLoaded(slide, key)) {
      failed.delete(key)
    }
  }
  if (visible.some(({ key }) => failed.has(key))) {
    return TILES_FAILED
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
  const failed = trackFailedTiles(slide)
  const view = await createSlideView(canvas, {
    slide,
    overlayStyle: { isRulerVisible: true },
    onRender: () => {
      const message = slideStatus(slide, failed)
      if (info.textContent !== message) {
        info.classList.toggle('jp-mod-error', message === TILES_FAILED)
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
