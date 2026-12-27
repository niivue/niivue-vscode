import type { ExtendedNiivue } from '@niivue/react'
import { mountFreeBrowse } from 'freebrowse'
import 'freebrowse/style.css'
import { useEffect, useRef } from 'preact/hooks'

/** The FreeBrowse GUI around one NiiVue instance of the app. */
export function FreeBrowseGui({ nv }: { nv: ExtendedNiivue }) {
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const handle = mountFreeBrowse(containerRef.current!, {
      nv,
      backend: null,
      persist: false,
      readUrlParams: false,
      // Shows the canvas at once instead of FreeBrowse's drop zone.
      dragDrop: false,
    })
    return () => handle.destroy()
  }, [nv])

  return <div ref={containerRef} className="h-full w-full" data-testid="freebrowse-gui" />
}
