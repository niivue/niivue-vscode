import type { ExtendedNiivue, ViewerGui } from '@niivue/react'
import { mountFreeBrowse } from 'freebrowse'
import 'freebrowse/style.css'
import { instanceCommands } from './instanceCommands'
import { releaseCanvas } from './handover'

/** FreeBrowse behind the common GUI contract. It shows one scene and keeps the others. */
export const freeBrowseGui: ViewerGui<ExtendedNiivue> = {
  async mount(container, { scenes, createViewer, services }) {
    const viewers = scenes.viewers.length > 0 ? scenes.viewers : [createViewer()]
    const nv = viewers[scenes.active] ?? viewers[0]!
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
      downloadDisabled: services.saveFile !== undefined,
    })
    await attached

    return {
      ...instanceCommands(nv),
      async unmount() {
        freeBrowse.destroy()
        await releaseCanvas(nv)
        return { viewers, active: viewers.indexOf(nv) }
      },
    }
  },
}
