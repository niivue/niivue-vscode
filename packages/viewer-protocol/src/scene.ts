/*
 * Draft of the commands on one open scene, for GUIs, hosts and agents alike.
 * They join `ViewerCommands` once a GUI implements them. All values are
 * structured-cloneable; a JSON transport encodes the bytes of a screenshot.
 */

/** Names a scene as long as it is open. */
export type SceneId = string

/**
 * The scene a command means. It may be left out while only one is open; with
 * several, the command rejects and names them.
 */
export interface SceneOption {
  scene?: SceneId
}

export type Vec3 = [number, number, number]

/** A place in world space in millimeters, or a voxel of the first volume, counted from 0. */
export type ScenePoint = { mm: Vec3 } | { vox: Vec3 }

/** What the crosshair is on. */
export interface SceneLocation {
  scene: SceneId
  /** World space, in millimeters also for a volume in micrometers. */
  mm: Vec3
  /** Voxel of the first volume, counted from 0. */
  vox: Vec3
  /** One per volume, in the order of the scene. */
  values: LocationValue[]
}

export interface LocationValue {
  /** Name of the volume. */
  name: string
  /** Null where the volume has no voxel. */
  value: number | null
  /** The region, for a volume of labels. */
  label?: string
  /** Voxel of this volume, counted from 0; missing where it has none. */
  vox?: Vec3
}

export type SliceName = 'axial' | 'coronal' | 'sagittal' | 'multiplanar' | 'render'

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
  /** `dims` counts the voxels along x, y and z, then the frames if there are several. */
  volumes: { name: string; dims: number[] }[]
  meshes: { name: string }[]
  /** Why the scene's file could not be opened. */
  error?: string
}

export interface SceneCommands {
  /** All open scenes. The one command without a `scene`, as it tells their names. */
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
