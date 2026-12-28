import { SHOW_RENDER } from '@niivue/niivue'
import type { ViewerGui } from '@niivue/viewer-gui'
import { render, type ComponentType } from 'preact'
import type { AppProps } from '../components/AppProps'
import { setFileSaver } from '../document'
import type { ExtendedNiivue } from '../events'
import { adoptSceneSettings } from '../sceneSettings'
import { releaseCanvas, uploadOnAttach } from './handover'

/** The app's own GUI behind the common GUI interface. It shows every scene. */
export function createOwnGui(
  appProps: AppProps,
  Page: ComponentType<{ appProps: AppProps }>,
): ViewerGui<ExtendedNiivue> {
  const { nvArray, selection } = appProps
  let stopLoadingHidden = () => {}

  /**
   * Files that the app's messages open while this GUI is not shown load without
   * a canvas. A tile that waits for its file is left for the canvas.
   */
  const loadHidden = () => {
    const seen = new Set<ExtendedNiivue>()
    stopLoadingHidden = nvArray.subscribe((viewers) => {
      for (const nv of viewers.filter((nv) => !nv.isNew && !seen.has(nv))) {
        seen.add(nv)
        uploadOnAttach(nv)
        nv.allowLoading()
      }
    })
  }

  // Also those that arrive before the first mount.
  loadHidden()

  return {
    async mount(container, { scenes, saveFile }) {
      stopLoadingHidden()
      // One still loading would reach the GPU while its canvas is attached.
      await Promise.all(nvArray.value.map((nv) => nv.loaded))
      const activeViewer = scenes.viewers[scenes.active]
      const viewers = scenes.viewers.filter((nv) => {
        nv.isLoaded = nv.volumes.length > 0 || nv.meshes.length > 0 || nv.signals.length > 0
        if (nv.isLoaded) {
          nv.loadError = ''
        }
        // The app handles the hotkeys itself; a document may have turned NiiVue's on.
        nv.isKeyboardShortcutEnabled = false
        nv.isViewModeHotKeyEnabled = false
        nv.isFrameHotKeyEnabled = false
        return nv.isLoaded || nv.loadError
      })
      if (activeViewer && viewers.includes(activeViewer)) {
        // The app keeps one view for all tiles and writes it into every instance. It
        // has no control for the 3D tile, which another GUI may have hidden.
        adoptSceneSettings(activeViewer, appProps)
        activeViewer.showRender = SHOW_RENDER.AUTO
        selection.value = [viewers.indexOf(activeViewer)]
      }
      // Behind them, what the app's messages opened while another GUI was shown.
      nvArray.value = [...viewers, ...nvArray.value]
      setFileSaver(saveFile)
      render(<Page appProps={appProps} />, container)

      return {
        async unmount() {
          await Promise.all(nvArray.value.map((nv) => nv.loaded))
          const viewers = nvArray.value
          const active = Math.max(0, viewers.indexOf(viewers[selection.value[0] ?? 0]!))
          await Promise.all(viewers.map(releaseCanvas))
          // Before the list is emptied: a tile destroys an instance that left the list.
          render(null, container)
          setFileSaver(null)
          nvArray.value = []
          loadHidden()
          return { viewers, active }
        },
      }
    },
  }
}
