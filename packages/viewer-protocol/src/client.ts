import type { SceneDocument } from './document'
import type { SceneCommands, SceneId, SceneLocation, SceneOption } from './scene'

/** A cancellable subscription returned by `ViewerCommands.on`. */
export interface Disposable {
  dispose(): void
}

/** Events a viewer emits toward the host, with their payload types. */
export interface ViewerEventMap {
  /** The viewer takes commands. */
  ready: void
  /** The crosshair moved or lies on other values; the same data as `readVoxel`. */
  locationChanged: SceneLocation
  /** A scene was opened or edited, so a saved copy is out of date. */
  documentChanged: { scene: SceneId }
}

export type ViewerEvent = keyof ViewerEventMap

/** A file to open: its bytes, or a URL for hosts whose page may fetch it. */
export type SceneFile = { name: string; data: ArrayBuffer } | { name: string; url: string }

/**
 * What a host or an agent asks of the GUI that is shown. All values are
 * structured-cloneable, so a transport can carry them between processes.
 */
export interface ViewerCommands extends SceneCommands {
  /**
   * Open images, surfaces or scene documents, each as a scene of its own; a GUI
   * that shows one scene loads them into it instead of what it held. With `add`,
   * load them into the open scene that `scene` means. Resolves to the scenes once
   * they can be used, and rejects with the reason when a file cannot be read.
   */
  openFiles(files: SceneFile[], options?: SceneOption & { add?: boolean }): Promise<SceneId[]>
  /** The scene as the bytes of an `.nvd` file, which `openFiles` opens again. */
  getDocument(options?: SceneOption): Promise<SceneDocument>
  on<E extends ViewerEvent>(event: E, cb: (payload: ViewerEventMap[E]) => void): Disposable
}
