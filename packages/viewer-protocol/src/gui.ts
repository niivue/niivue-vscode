import type { ViewerClient } from './client'

/*
 * Draft of the contract that lets any viewer GUI run in any host. Two layers:
 * `ViewerGui` puts a GUI on live viewer instances in the same page;
 * `ViewerCommands` (host to GUI) and `HostServices` (GUI to host) carry only
 * structured-cloneable values, so a transport can send them between processes.
 */

/** A file to open: its bytes, or a URL for hosts whose page may fetch it. */
export type SceneFile = { name: string; data: ArrayBuffer } | { name: string; url: string }

/** View settings that every GUI keeps, whatever else its own settings hold. */
export interface ViewSettings {
  crosshair: boolean
  interpolation: boolean
  colorbar: boolean
  radiological: boolean
}

/** What a host asks of the GUI that is shown. */
export interface ViewerCommands extends Omit<ViewerClient, 'applyPatch'> {
  /**
   * Open files as new scenes; a GUI that shows one scene replaces it. With
   * `add`, load them into the active scene. Rejects when a file cannot be read.
   */
  openFiles(files: SceneFile[], options?: { add?: boolean }): Promise<void>
  getSettings(): Promise<ViewSettings>
  setSettings(settings: Partial<ViewSettings>): Promise<void>
}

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

export interface MountedGui<TViewer> extends ViewerCommands {
  /** Remove the GUI and hand all scenes back without a canvas. */
  unmount(): Promise<Scenes<TViewer>>
}

/** A GUI for live viewers in the same page. `TViewer` is the viewer class both sides use. */
export interface ViewerGui<TViewer> {
  /** Resolves when the GUI takes commands. */
  mount(container: HTMLElement, context: GuiContext<TViewer>): Promise<MountedGui<TViewer>>
}
