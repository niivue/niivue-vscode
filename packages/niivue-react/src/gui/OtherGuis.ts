import { createContext } from 'preact'

/** What the menu offers of the other GUIs. Null where the app cannot show them. */
export const OtherGuis = createContext<{
  guis: readonly { id: string; label: string }[]
  /** Shows the images of the app in this GUI. */
  open(id: string): void
} | null>(null)
