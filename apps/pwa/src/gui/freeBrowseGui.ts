import type { ExtendedNiivue, ViewerGui } from '@niivue/react'
import { mountFreeBrowse } from 'freebrowse'
import 'freebrowse/style.css'
import { releaseCanvas } from './handover'

/** FreeBrowse keeps its choice of tool between mounts, but not on the instance. */
let isPenSelected = false

/** FreeBrowse behind the common GUI interface. It shows the active scene and keeps the others. */
export const freeBrowseGui: ViewerGui<ExtendedNiivue> = {
  async mount(container, { scenes: { viewers, active } }) {
    const nv = viewers[active] ?? viewers[0]!
    const attached = new Promise((resolve) =>
      nv.addEventListener('viewAttached', resolve, { once: true }),
    )
    const freeBrowse = mountFreeBrowse(container, {
      nv,
      backend: null,
      persist: false,
      readUrlParams: false,
      // Shows the canvas at once instead of FreeBrowse's drop zone.
      dragDrop: false,
      // It can only save through a browser download, not through the host.
      downloadDisabled: true,
    })
    await attached
    if (nv.drawingVolume) {
      // It reads a drawing from this event only, and would offer to create an empty one.
      nv.dispatchEvent(new CustomEvent('drawingChanged', { detail: { action: 'load' } }))
      nv.drawIsEnabled = isPenSelected
    }

    return {
      async unmount() {
        freeBrowse.destroy()
        if (nv.drawingVolume) {
          isPenSelected = nv.drawIsEnabled
          nv.drawIsEnabled = false
        }
        await releaseCanvas(nv)
        return { viewers, active: viewers.indexOf(nv) }
      },
    }
  },
}
