import { SHOW_RENDER } from '@niivue/niivue'
import { initCanvas, type AppProps, type ExtendedNiivue } from '@niivue/react'
import { useSignal } from '@preact/signals'
import type { ComponentChildren } from 'preact'
import { useEffect } from 'preact/hooks'
import { releaseCanvas } from './handover'

/**
 * Developer switch between the app's own GUI (`children`) and FreeBrowse, for
 * the same NiiVue instance. `?gui=freebrowse` starts in FreeBrowse, once the
 * images of the URL are loaded; `?gui=niivue` only adds the button.
 */
export function GuiSwitch({
  appProps,
  children,
}: {
  appProps: AppProps
  children: ComponentChildren
}) {
  const { nvArray, selection, sliceType } = appProps
  // The instance FreeBrowse shows; null while the app shows its own GUI.
  const shown = useSignal<ExtendedNiivue | null>(null)
  const freeBrowse = useSignal<typeof import('./FreeBrowseGui') | null>(null)
  const isBusy = useSignal(false)
  const isStartPending = useSignal(
    new URLSearchParams(window.location.search).get('gui') === 'freebrowse',
  )

  const showFreeBrowse = async () => {
    // Loaded first, so that a failure leaves the app's own GUI as it is.
    freeBrowse.value ??= await import('./FreeBrowseGui')
    if (nvArray.value.length === 0) {
      initCanvas(appProps)
      nvArray.value[0]!.isNew = false
    }
    const nv = nvArray.value[selection.value[0] ?? 0] ?? nvArray.value[0]!
    // The other instances stay in nvArray without a canvas until the way back.
    await Promise.all(nvArray.value.map(releaseCanvas))
    shown.value = nv
  }

  const showOwnGui = async () => {
    const nv = shown.value!
    await releaseCanvas(nv)
    nv.isLoaded = nv.volumes.length > 0 || nv.meshes.length > 0
    // The app keeps one view for all tiles and writes it into every instance. It
    // has no control for the 3D tile, which FreeBrowse hides in some views.
    sliceType.value = nv.sliceType
    nv.showRender = SHOW_RENDER.AUTO
    shown.value = null
    nvArray.value = nv.isLoaded ? [...nvArray.value] : nvArray.value.filter((other) => other !== nv)
  }

  const toggle = async () => {
    isBusy.value = true
    try {
      await (shown.value ? showOwnGui() : showFreeBrowse())
    } finally {
      isBusy.value = false
    }
  }

  const hasImages = new URLSearchParams(window.location.search).has('images')
  const isReady = hasImages
    ? nvArray.value.length > 0 && nvArray.value.every((nv) => nv.isLoaded || nv.loadError)
    : true
  useEffect(() => {
    if (isStartPending.value && isReady) {
      isStartPending.value = false
      toggle()
    }
  }, [isReady])

  const FreeBrowseGui = freeBrowse.value?.FreeBrowseGui
  return (
    <>
      {shown.value && FreeBrowseGui ? <FreeBrowseGui nv={shown.value} /> : children}
      <button
        type="button"
        data-testid="gui-switch"
        disabled={isBusy.value}
        onClick={toggle}
        className="fixed bottom-8 right-2 z-50 rounded bg-blue-700 px-2 py-1 text-xs text-white"
      >
        {shown.value ? 'Own GUI' : 'FreeBrowse GUI'}
      </button>
    </>
  )
}
