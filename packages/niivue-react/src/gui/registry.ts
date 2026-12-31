import type { ViewerGui } from '@niivue/viewer-gui'
import type { ExtendedNiivue } from '../events'

export interface GuiEntry {
  id: string
  label: string
  /** Its code is in `others/`, so that it only loads when the user opens it. */
  load(): Promise<ViewerGui<ExtendedNiivue>>
}

/** The GUIs besides the app's own. Every app that uses `GuiSwitch` has them in its menu. */
export const otherGuis: GuiEntry[] = [
  {
    id: 'freebrowse',
    label: 'FreeBrowse',
    load: async () => (await import('./others/freeBrowse')).freeBrowseGui,
  },
]
