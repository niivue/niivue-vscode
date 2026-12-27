import { SHOW_RENDER } from '@niivue/niivue'
import {
  createViewerClient,
  handleMessage,
  setFileSaver,
  type AppProps,
  type Disposable,
  type ExtendedNiivue,
  type ViewerGui,
} from '@niivue/react'
import { effect } from '@preact/signals'
import { render, type ComponentType } from 'preact'
import { releaseCanvas } from './handover'
import { onInstanceEvent } from './instanceCommands'

/** The app's own GUI behind the common GUI contract. It shows every scene. */
export function createOwnGui(
  appProps: AppProps,
  Page: ComponentType<{ appProps: AppProps }>,
): ViewerGui<ExtendedNiivue> {
  const { nvArray, selection, sliceType, settings } = appProps
  const client = createViewerClient(appProps)
  const activeIndex = () => (nvArray.value[selection.value[0] ?? 0] ? (selection.value[0] ?? 0) : 0)

  /** The canvas component loads what a message leaves on the instance. */
  const whenLoaded = (nv: ExtendedNiivue) =>
    new Promise<void>((resolve, reject) => {
      const stop = effect(() => {
        const isOpen = nvArray.value.includes(nv)
        if (isOpen && !nv.isLoaded && !nv.loadError) {
          return
        }
        if (nv.isLoaded) {
          resolve()
        } else {
          reject(new Error(nv.loadError || 'The image was closed while loading'))
        }
        queueMicrotask(() => stop())
      })
    })

  const openMessage = async (type: string, body: Record<string, unknown>) => {
    const loadedBefore = new Set(nvArray.value.filter((nv) => !nv.isNew))
    await handleMessage({ type, body }, appProps)
    const opened = nvArray.value.filter((nv) => !nv.isNew && !loadedBefore.has(nv))
    await Promise.all(opened.map(whenLoaded))
  }

  return {
    async mount(container, { scenes, services }) {
      const { active } = scenes
      const activeViewer = scenes.viewers[active]
      const viewers = scenes.viewers.filter((nv) => {
        nv.isLoaded = nv.volumes.length > 0 || nv.meshes.length > 0 || nv.signals.length > 0
        if (nv.isLoaded) {
          nv.loadError = ''
        }
        // The app handles the hotkeys itself; a document may have turned NiiVue's on.
        nv.isKeyboardShortcutEnabled = false
        nv.isViewModeHotKeyEnabled = false
        nv.isFrameHotKeyEnabled = false
        // Kept too: an instance whose image is still to be loaded.
        return nv.isLoaded || nv.body || nv.documentData || nv.loadError
      })
      if (activeViewer && viewers.includes(activeViewer)) {
        // The app keeps one view for all tiles and writes it into every instance. It
        // has no control for the 3D tile, which another GUI may have hidden.
        sliceType.value = activeViewer.sliceType
        activeViewer.showRender = SHOW_RENDER.AUTO
        selection.value = [viewers.indexOf(activeViewer)]
      }
      // Behind them, what the app's messages opened while another GUI was shown.
      nvArray.value = [...viewers, ...nvArray.value]
      setFileSaver(services.saveFile ?? null)
      render(<Page appProps={appProps} />, container)

      return {
        applyDocument: (doc) =>
          openMessage('loadDocument', { document: doc, name: 'document.nvd' }),
        getDocument: () => client.getDocument(),
        async openFiles(files, { add = false } = {}) {
          for (const file of files) {
            const body =
              'url' in file ? { uri: file.url, data: '' } : { uri: file.name, data: file.data }
            const target = nvArray.value[activeIndex()]
            if (add && target?.isLoaded) {
              const overlay = { ...body, index: activeIndex() }
              await handleMessage({ type: 'overlay', body: overlay }, appProps)
            } else {
              await openMessage('addImage', body)
            }
          }
        },
        async getSettings() {
          const { showCrosshairs, interpolation, colorbar, radiologicalConvention } = settings.value
          return {
            crosshair: showCrosshairs,
            interpolation,
            colorbar,
            radiological: radiologicalConvention,
          }
        },
        async setSettings({ crosshair, interpolation, colorbar, radiological }) {
          const old = settings.value
          settings.value = {
            ...old,
            showCrosshairs: crosshair ?? old.showCrosshairs,
            interpolation: interpolation ?? old.interpolation,
            colorbar: colorbar ?? old.colorbar,
            radiologicalConvention: radiological ?? old.radiologicalConvention,
          }
        },
        on(event, cb) {
          if (event !== 'documentChanged') {
            return client.on(event, cb)
          }
          // The client reports only its own loads; the instances report every edit.
          let subscriptions: Disposable[] = []
          const unsubscribe = () => subscriptions.forEach((subscription) => subscription.dispose())
          const stop = effect(() => {
            unsubscribe()
            subscriptions = nvArray.value.map((nv) => onInstanceEvent(nv, event, cb))
          })
          return {
            dispose() {
              stop()
              unsubscribe()
            },
          }
        },
        async unmount() {
          const scenes = { viewers: nvArray.value, active: activeIndex() }
          await Promise.all(scenes.viewers.map(releaseCanvas))
          // Before the list is emptied: a tile destroys an instance that left the list.
          render(null, container)
          setFileSaver(null)
          nvArray.value = []
          return scenes
        },
      }
    },
  }
}
