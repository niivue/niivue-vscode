/*
 * What a viewer GUI supports to run in any host: start on live viewer
 * instances, hand them back, and save files through the host. Whatever is added
 * later is optional on both sides, so a GUI built on these three keeps working.
 */

/** Live viewer instances, one per scene, which outlive the GUI that shows them. */
export interface Scenes<TViewer> {
  /** At least one when a GUI is mounted; its scene may be empty. */
  viewers: TViewer[]
  /** Index of the scene the user works in. */
  active: number
}

export interface GuiContext<TViewer> {
  /**
   * Without a canvas; the GUI attaches those it shows. It may show the active
   * scene only, and then keeps the others untouched and hands them back too.
   */
  scenes: Scenes<TViewer>
  /**
   * Used for all saving. Resolves to where the file went, or null when that is
   * not known or the user cancelled.
   */
  saveFile(bytes: Uint8Array<ArrayBuffer>, name: string, mimeType: string): Promise<string | null>
}

export interface GuiHandle<TViewer> {
  /**
   * Remove the GUI and hand all scenes back without a canvas. What the user
   * edited is in the scenes by then, also when it is not saved.
   */
  unmount(): Promise<Scenes<TViewer>>
}

/** A GUI for live viewers in the same page. `TViewer` is the viewer class both sides use. */
export interface ViewerGui<TViewer> {
  /**
   * Fill `container`, whatever its size, and leave the page around it alone.
   * Resolves when the GUI is in place; its scenes may still be drawing.
   */
  mount(container: HTMLElement, context: GuiContext<TViewer>): Promise<GuiHandle<TViewer>>
}
