import {
  Container,
  ImageDrop,
  Menu,
  StatusBar,
  createViewerClient,
  listenToMessages,
  type AppProps,
} from '@niivue/react'
import { computed } from '@preact/signals'
import { useEffect, useState } from 'preact/hooks'
import { HomeScreen } from './components/HomeScreen'

// Build metadata for the brand menu's About dialog (injected by vite.config.ts).
const appInfo = {
  version: __GIT_HASH__,
  buildDate: __BUILD_DATE__,
  repoUrl: __GIT_REPO_URL__,
}

// Developer switch to another GUI: `?gui=` in development builds and in builds
// made with VITE_GUI_SWITCH=true. Other builds do not contain the other GUI.
const hasGuiSwitch =
  (import.meta.env.DEV || import.meta.env.VITE_GUI_SWITCH === 'true') &&
  new URLSearchParams(window.location.search).has('gui')

export const Pwa = ({ appProps }: { appProps: AppProps }) => {
  const nImages = computed(() => appProps.nvArray.value.length)
  const showHomeScreen = computed(() => nImages.value == 0)
  const [guiSwitch, setGuiSwitch] = useState<typeof import('./gui/GuiSwitch') | null>(null)

  useEffect(() => {
    listenToMessages(appProps)
    // Expose appProps + the Viewer-Host Protocol client to window for E2E
    // testing and programmatic use. The UI's drop/menu paths share the same
    // message bus the client wraps.
    if (import.meta.env.DEV || (window as any).PLAYWRIGHT_TEST) {
      ;(window as any).appProps = appProps
      ;(window as any).viewerClient = createViewerClient(appProps)
    }

    if ('launchQueue' in window) {
      const launchQueue = (window as any).launchQueue
      launchQueue.setConsumer(async (launchParams: any) => {
        if (!launchParams.files || launchParams.files.length === 0) {
          return
        }
        window.postMessage({
          type: 'initCanvas',
          body: { n: launchParams.files.length },
        })
        for (const fileHandle of launchParams.files) {
          const file = await fileHandle.getFile()
          const data = await file.arrayBuffer()
          window.postMessage({
            type: 'addImage',
            body: {
              data,
              uri: file.name,
            },
          })
        }
      })
    }

    if (hasGuiSwitch) {
      import('./gui/GuiSwitch').then(setGuiSwitch, console.error)
    }

    document.dispatchEvent(new Event('AppReady'))
  }, [])

  const ownGui = (
    <ImageDrop>
      <Menu {...appProps} appInfo={appInfo} />
      {showHomeScreen.value && <HomeScreen />}
      <Container {...appProps} />
      {appProps.hideUI.value > 0 && <StatusBar {...appProps} />}
    </ImageDrop>
  )
  if (!hasGuiSwitch) {
    return ownGui
  }
  // Shown only inside the switch: moving it there later would remount its canvases.
  return guiSwitch && <guiSwitch.GuiSwitch appProps={appProps}>{ownGui}</guiSwitch.GuiSwitch>
}
