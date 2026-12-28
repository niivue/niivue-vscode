import type { SceneFile, ViewerCommands } from './client'

/*
 * What lets any viewer GUI run in any host: `ViewerGui` puts a GUI on live
 * viewer instances in the same page. The host then drives it by the
 * `ViewerCommands`, and the GUI asks its host through `HostServices`.
 */

/** What a GUI may ask of its host. A missing service means the GUI does it itself. */
export interface HostServices {
  /** Resolves to where the file went, or null when the user cancelled. */
  saveFile?(bytes: Uint8Array<ArrayBuffer>, name: string, mimeType: string): Promise<string | null>
  /** Show the host's open dialog. Resolves to no files when the user cancelled. */
  pickFiles?(): Promise<SceneFile[]>
}

/** Live viewer instances, one per scene, which outlive the GUI that shows them. */
export interface Scenes<TViewer> {
  viewers: TViewer[]
  /** Index of the scene a GUI with one canvas shows. */
  active: number
}

export interface GuiContext<TViewer> {
  /** Without a canvas; the GUI attaches those it shows. */
  scenes: Scenes<TViewer>
  createViewer(): TViewer
  services: HostServices
}

/** Its commands reach the scenes it shows. The view and settings are those of the instances. */
export interface MountedGui<TViewer> extends ViewerCommands {
  /** Remove the GUI and hand all scenes back without a canvas. */
  unmount(): Promise<Scenes<TViewer>>
}

/** A GUI for live viewers in the same page. `TViewer` is the viewer class both sides use. */
export interface ViewerGui<TViewer> {
  /** Resolves when the GUI takes commands. */
  mount(container: HTMLElement, context: GuiContext<TViewer>): Promise<MountedGui<TViewer>>
}
