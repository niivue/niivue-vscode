/*
 * The commands on one open scene, for GUIs, hosts and agents alike. All values
 * are structured-cloneable; a JSON transport encodes the bytes of a screenshot.
 *
 * Voxels and `dims` are in RAS order (i to the right, j anterior, k superior),
 * whatever order the file stores, and voxels are counted from 0.
 */

/**
 * Names a scene as long as it is open and shows the same image, also when
 * others close. Never used again.
 *
 * Once the first volume (without volumes: the first mesh) is another one, by
 * whatever means, the scene has a new name and the old one is an error. It
 * keeps the name when overlays, layers or drawings are added, the frame or the
 * view changes, or another GUI shows it.
 */
export type SceneId = string

/**
 * The scene a command means. It may be left out while only one is open; with
 * several, the command rejects and names them.
 */
export interface SceneOption {
  scene?: SceneId | undefined
}

export type Vec3 = [number, number, number]

/** A place in world space in millimeters, or a voxel of the first volume. */
export type ScenePoint = { mm: Vec3 } | { vox: Vec3 }

/** What the crosshair is on. */
export interface SceneLocation {
  scene: SceneId
  /** World space, in millimeters also for a volume in micrometers. */
  mm: Vec3
  /** Voxel of the first volume. */
  vox: Vec3
  /** One per volume, in the order of the scene. */
  values: LocationValue[]
}

export interface LocationValue {
  /** Name of the volume. */
  name: string
  /** Of the frame that is shown; null where the volume has no voxel. */
  value: number | null
  /** The frame that is shown, counted from 0, for a volume with several. */
  frame?: number
  /** The region, for a volume of labels. */
  label?: string
  /** Voxel of this volume; missing where it has none. */
  vox?: Vec3
}

/** `none` leaves the whole canvas to the graph of a time series or spectrum. */
export type SliceName = 'axial' | 'coronal' | 'sagittal' | 'multiplanar' | 'render' | 'none'

/** How a scene is shown. The viewer instance holds it, and the GUI follows. */
export interface SceneView {
  slice: SliceName
  crosshair: boolean
  interpolation: boolean
  colorbar: boolean
  radiological: boolean
}

export interface SceneScreenshot {
  data: Uint8Array<ArrayBuffer>
  mimeType: 'image/png'
  width: number
  height: number
}

export interface SceneDescription {
  scene: SceneId
  /** The scene the user works in: the selected one, else the first. */
  isActive: boolean
  /** `dims` counts the voxels along i, j and k, then the frames if there are several. */
  volumes: { name: string; dims: number[] }[]
  meshes: { name: string }[]
  /** Why the scene's file could not be opened. */
  error?: string
}

export interface SceneCommands {
  /** All open scenes that the GUI shows. The one command without a `scene`, as it tells their names. */
  describeScenes(): Promise<SceneDescription[]>
  getView(options?: SceneOption): Promise<SceneView>
  /**
   * Change what is given and resolve to the view that results, once it is
   * drawn. A GUI with one view for all its scenes changes it for all.
   */
  setView(view: Partial<SceneView>, options?: SceneOption): Promise<SceneView>
  /**
   * The values at a point, or at the crosshair. The crosshair moves to the
   * point. Rejects outside the first volume.
   */
  readVoxel(options?: SceneOption & { at?: ScenePoint }): Promise<SceneLocation>
  /** The scene as it is drawn now, scaled down to `maxWidth` pixels. */
  screenshot(options?: SceneOption & { maxWidth?: number }): Promise<SceneScreenshot>
}
