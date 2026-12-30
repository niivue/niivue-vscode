import type { ViewerGui } from '@niivue/viewer-gui'
import { mountFreeBrowse } from 'freebrowse'
import styles from 'freebrowse/style.css?inline'
import type { ExtendedNiivue } from '../../events'
import { releaseCanvas } from '../handover'

/**
 * FreeBrowse shows the same tool and pen on every mount, but sets them on an
 * instance only when the user changes them.
 */
let pen = { isEnabled: false, value: 1, isFilled: false, isOverwriting: false }

function readPen(nv: ExtendedNiivue): typeof pen {
  return {
    isEnabled: nv.drawIsEnabled,
    value: nv.drawPenValue,
    isFilled: nv.drawPenFilled,
    isOverwriting: nv.drawIsFillOverwriting,
  }
}

function setPen(nv: ExtendedNiivue, { isEnabled, value, isFilled, isOverwriting }: typeof pen) {
  nv.drawPenValue = value
  nv.drawPenFilled = isFilled
  nv.drawIsFillOverwriting = isOverwriting
  nv.drawIsEnabled = isEnabled
}

const START_MS = 10_000

/** Settles with the attach that FreeBrowse starts and does not wait for itself. */
function attachedByGui(nv: ExtendedNiivue): Promise<void> {
  return new Promise((resolve, reject) => {
    const restore = () => {
      clearTimeout(timer)
      Reflect.deleteProperty(nv, 'attachToCanvas')
    }
    const timer = setTimeout(() => {
      restore()
      reject(new Error('It did not start'))
    }, START_MS)
    nv.attachToCanvas = async (...args) => {
      restore()
      try {
        await nv.attachToCanvas(...args)
        resolve()
      } catch (error) {
        reject(error)
      }
      return nv
    }
  })
}

/** FreeBrowse behind the common GUI interface. It shows the active scene and keeps the others. */
export const freeBrowseGui: ViewerGui<ExtendedNiivue> = {
  async mount(container, { scenes: { viewers, active } }) {
    const nv = viewers[active] ?? viewers[0]!
    const attached = attachedByGui(nv)
    // On the page only while it is shown, as some of it reaches the whole page.
    const style = document.createElement('style')
    style.textContent = styles
    document.head.append(style)
    let freeBrowse: ReturnType<typeof mountFreeBrowse> | undefined
    const remove = () => {
      style.remove()
      freeBrowse?.destroy()
    }
    try {
      freeBrowse = mountFreeBrowse(container, {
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
      // It learns only from this event whether there is a drawing, and otherwise
      // goes by the last scene it showed.
      nv.dispatchEvent(new CustomEvent('drawingChanged', { detail: { action: 'load' } }))
      // Its footer has no coordinates before the first of these events.
      if (nv.volumes.length > 0) {
        nv.createOnLocationChange()
      }
      // Also when off, as a scene file with a drawing turns the pen on.
      setPen(nv, pen)
    } catch (error) {
      attached.catch(() => {})
      remove()
      throw error
    }

    return {
      async unmount() {
        remove()
        pen = readPen(nv)
        nv.drawIsEnabled = false
        await releaseCanvas(nv)
        return { viewers, active: viewers.indexOf(nv) }
      },
    }
  },
}
