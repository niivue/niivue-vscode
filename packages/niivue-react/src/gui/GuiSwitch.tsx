import type { Scenes } from '@niivue/viewer-gui'
import { useSignal } from '@preact/signals'
import type { ComponentType } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { AppProps } from '../components/AppProps'
import type { ExtendedNiivue } from '../events'
import { showBriefly } from './briefly'
import './GuiHost.css'
import { releaseCanvas, takeScenes } from './handover'
import { OtherGuis } from './OtherGuis'
import { otherGuis } from './registry'

type Host = typeof import('./GuiHost').GuiHost

/**
 * Shows the app and offers other GUIs for the same images in its menu. For apps
 * where `saveFile` works, as a mask drawn there has to be saved. Nothing of the
 * other GUIs loads before the user opens one, or `?gui=` in the address does.
 */
export function GuiSwitch({
  appProps,
  Page,
}: {
  appProps: AppProps
  Page: ComponentType<{ appProps: AppProps }>
}) {
  const [parameter] = useState(() => new URLSearchParams(window.location.search).get('gui'))
  const [isPageShown, setIsPageShown] = useState(parameter === null)
  const [host, setHost] = useState<{
    Host: Host
    start?: { id: string; scenes: Scenes<ExtendedNiivue> }
  } | null>(null)
  const isOpening = useRef(false)
  const pageRemoved = useRef(() => {})
  const message = useSignal('')

  useLayoutEffect(() => {
    if (!isPageShown) {
      pageRemoved.current()
    }
  }, [isPageShown])

  useEffect(() => {
    if (parameter !== null) {
      import('./GuiHost').then(
        ({ GuiHost }) => setHost({ Host: GuiHost }),
        (error) => {
          console.error(error)
          setIsPageShown(true)
        },
      )
    }
  }, [])

  const open = async (id: string) => {
    const entry = otherGuis.find((gui) => gui.id === id)
    if (!entry || isOpening.current) {
      return
    }
    isOpening.current = true
    message.value = `Opening ${entry.label}...`
    let isLoaded = false
    let isPageRemoved = false
    const removePage = async () => {
      if (!isPageRemoved) {
        isPageRemoved = true
        await new Promise<void>((resolve) => {
          pageRemoved.current = resolve
          setIsPageShown(false)
        })
      }
    }
    try {
      // Loaded first, so that a failure leaves the app as it is.
      const [{ GuiHost }] = await Promise.all([import('./GuiHost'), entry.load()])
      isLoaded = true
      const scenes = await takeScenes(appProps, removePage)
      setHost({ Host: GuiHost, start: { id, scenes } })
    } catch (error) {
      console.error(error)
      if (isLoaded) {
        // Some images may be off their canvas already: a new page gives each a new one.
        await removePage()
        await Promise.allSettled(appProps.nvArray.value.map(releaseCanvas))
        setIsPageShown(true)
      }
      isOpening.current = false
      const reason = error instanceof Error ? error.message : error
      showBriefly(message, `${entry.label} could not be opened: ${reason}`)
    }
  }

  if (host) {
    return <host.Host appProps={appProps} Page={Page} start={host.start} />
  }
  return (
    <>
      {isPageShown && (
        <OtherGuis.Provider value={{ guis: otherGuis, open }}>
          <Page appProps={appProps} />
        </OtherGuis.Provider>
      )}
      {message.value && (
        <div className="nv-gui-controls" role="status" data-testid="gui-switch-status">
          {message.value}
        </div>
      )}
    </>
  )
}
