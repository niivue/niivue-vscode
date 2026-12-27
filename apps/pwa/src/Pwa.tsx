import {
  Container,
  ImageDrop,
  Menu,
  StatusBar,
  createViewerCommands,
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
  const [guiHost, setGuiHost] = useState<typeof import('./gui/GuiHost') | null>(null)

  useEffect(() => {
    listenToMessages(appProps)
    // Expose appProps + the Viewer-Host Protocol commands to window for E2E
    // testing and programmatic use. The UI's drop/menu paths share the same
    // message bus the commands wrap.
    if (import.meta.env.DEV || (window as any).PLAYWRIGHT_TEST) {
      ;(window as any).appProps = appProps
      ;(window as any).viewerClient = createViewerCommands(appProps)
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
      import('./gui/GuiHost').then(setGuiHost, console.error)
    }

    document.dispatchEvent(new Event('AppReady'))
  }, [])

  if (hasGuiSwitch) {
    return guiHost && <guiHost.GuiHost appProps={appProps} Page={Page} />
  }
  return <Page appProps={appProps} />
}

const Page = ({ appProps }: { appProps: AppProps }) => {
  const nImages = computed(() => appProps.nvArray.value.length)
  const showHomeScreen = computed(() => nImages.value == 0)

  return (
    <ImageDrop>
      <Menu {...appProps} appInfo={appInfo} />
      {showHomeScreen.value && <HomeScreen />}
      <Container {...appProps} />
      {appProps.hideUI.value > 0 && <StatusBar {...appProps} />}
    </ImageDrop>
  )
}
