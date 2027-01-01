import { type NiiVueLocation, SLICE_TYPE } from '@niivue/niivue'
import type {
  Disposable,
  SceneCommands,
  SceneId,
  SceneLocation,
  SceneOption,
  SceneView,
  SliceName,
  Vec3,
  ViewerCommands,
  ViewerEvent,
  ViewerEventMap,
} from '@niivue/viewer-protocol'
import type { ExtendedNiivue } from './events'
import { showCrosshair } from './sceneSettings'
import { captureScreenshot } from './screenshot'

/** The instances whose scenes a GUI shows. */
export interface ShownScenes {
  /** Those that are loaded or failed to. */
  viewers(): ExtendedNiivue[]
  /** The one the user works in. */
  active(): ExtendedNiivue | undefined
  /** Call `cb` with the instances now and whenever they change. Returns how to stop. */
  watch(cb: (viewers: ExtendedNiivue[]) => void): () => void
}

const SLICE_TYPES: Record<SliceName, number> = {
  axial: SLICE_TYPE.AXIAL,
  coronal: SLICE_TYPE.CORONAL,
  sagittal: SLICE_TYPE.SAGITTAL,
  multiplanar: SLICE_TYPE.MULTIPLANAR,
  render: SLICE_TYPE.RENDER,
  none: SLICE_TYPE.NONE,
}

/** `first` is what the name stands for, not set until the scene holds something. */
const sceneNames = new WeakMap<ExtendedNiivue, { id: SceneId; first?: object }>()
let sceneCount = 0

/** The image that a scene is about: the first volume, or without one the first mesh or signal. */
export function firstItemOf(nv: ExtendedNiivue): object | undefined {
  return nv.volumes[0] ?? nv.meshes[0] ?? nv.signals?.[0]
}

/** The name of the scene in `nv`, a new one once its first image is another. */
export function sceneIdOf(nv: ExtendedNiivue): SceneId {
  const first = firstItemOf(nv)
  let name = sceneNames.get(nv)
  if (!name || (name.first && name.first !== first)) {
    name = { id: `scene-${++sceneCount}` }
    sceneNames.set(nv, name)
  }
  name.first ??= first
  return name.id
}

function sceneTitle(nv: ExtendedNiivue): string {
  const name = nv.volumes[0]?.name ?? nv.meshes[0]?.name
  return name ? `${sceneIdOf(nv)} (${name})` : sceneIdOf(nv)
}

/** The instance a command means: the one it names, or the only one. */
export function findScene(viewers: ExtendedNiivue[], { scene }: SceneOption = {}): ExtendedNiivue {
  if (viewers.length === 0) {
    throw new Error('No scene is open')
  }
  const titles = viewers.map(sceneTitle).join(', ')
  if (scene === undefined && viewers.length > 1) {
    throw new Error(`Several scenes are open, name one of them: ${titles}`)
  }
  const nv = scene === undefined ? viewers[0] : viewers.find((nv) => sceneIdOf(nv) === scene)
  if (!nv) {
    throw new Error(`There is no scene ${scene}. Open are: ${titles}`)
  }
  if (nv.loadError) {
    throw new Error(nv.loadError)
  }
  return nv
}

/** Millimeters per unit of NiiVue's world space, which is the one of the first volume. */
function mmPerUnit(nv: ExtendedNiivue): number {
  const unit = (nv.volumes[0]?.hdr?.xyzt_units ?? 0) & 7
  return unit === 3 ? 1e-3 : unit === 1 ? 1e3 : 1
}

const toVec3 = (values: ArrayLike<number>): Vec3 => [values[0], values[1], values[2]]

function isInside(vox: ArrayLike<number>, dimsRAS: ArrayLike<number> | undefined): boolean {
  return [0, 1, 2].every(
    (i) => Math.round(vox[i]) >= 0 && Math.round(vox[i]) < (dimsRAS?.[i + 1] ?? Infinity),
  )
}

function toSceneLocation(nv: ExtendedNiivue, location: NiiVueLocation): SceneLocation {
  const scale = mmPerUnit(nv)
  return {
    scene: sceneIdOf(nv),
    mm: toVec3(Array.from(location.mm, (value) => value * scale)),
    vox: toVec3(location.vox),
    values: location.values.map(({ id, name, value, label, vox }) => {
      const volume = nv.volumes.find((volume) => volume.id === id)
      // NiiVue reads 0 where a volume has no voxel.
      if (!isInside(vox, volume?.dimsRAS)) {
        return { name, value: null }
      }
      return {
        name,
        value,
        ...((volume?.nFrame4D ?? 1) > 1 ? { frame: volume?.frame4D ?? 0 } : {}),
        ...(label === undefined ? {} : { label }),
        vox: toVec3(vox),
      }
    }),
  }
}

function getView(nv: ExtendedNiivue): SceneView {
  const names = Object.keys(SLICE_TYPES) as SliceName[]
  return {
    slice: names.find((name) => SLICE_TYPES[name] === nv.sliceType) ?? 'multiplanar',
    crosshair: nv.crosshairWidth > 0,
    interpolation: !nv.volumeIsNearestInterpolation,
    colorbar: nv.isColorbarVisible,
    radiological: nv.isRadiological,
  }
}

function setView(nv: ExtendedNiivue, view: Partial<SceneView>) {
  const { slice, crosshair, interpolation, colorbar, radiological } = view
  if (slice !== undefined) {
    if (!Object.keys(SLICE_TYPES).includes(slice)) {
      throw new Error(`There is no slice "${slice}"`)
    }
    nv.sliceType = SLICE_TYPES[slice]
  }
  if (crosshair !== undefined) showCrosshair(nv, crosshair)
  if (interpolation !== undefined) nv.volumeIsNearestInterpolation = !interpolation
  if (colorbar !== undefined) nv.isColorbarVisible = colorbar
  if (radiological !== undefined) nv.isRadiological = radiological
}

/** A GUI lays its canvases out again for another view. Hidden pages get no frames. */
function nextLayout(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 200)
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
}

function readVoxel(
  nv: ExtendedNiivue,
  at: { mm: Vec3 } | { vox: Vec3 } | undefined,
): SceneLocation {
  const dims = nv.volumes[0]?.dimsRAS
  if (!dims) {
    throw new Error('The scene has no volume to read')
  }
  let place: Vec3 | null = null
  if (at) {
    const scale = mmPerUnit(nv)
    place =
      'mm' in at ? toVec3(at.mm.map((value) => value / scale)) : (nv.vox2mm(at.vox) as Vec3 | null)
    const vox = 'vox' in at ? at.vox : place && nv.mm2vox(place)
    if (!place || !vox || !isInside(vox, dims)) {
      const size = Array.from(dims).slice(1, 4).join(' x ')
      throw new Error(`The point is outside the volume of ${size} voxels`)
    }
  }
  let location: NiiVueLocation | undefined
  const onLocation = (e: CustomEvent<NiiVueLocation>) => (location = e.detail)
  nv.addEventListener('locationChange', onLocation)
  try {
    if (place) {
      nv.setCrosshairPos(place)
    } else {
      nv.createOnLocationChange()
    }
  } finally {
    nv.removeEventListener('locationChange', onLocation)
  }
  if (!location) {
    throw new Error('NiiVue did not report a location')
  }
  return toSceneLocation(nv, location)
}

async function screenshot(nv: ExtendedNiivue, maxWidth = Infinity) {
  if (!(maxWidth >= 1)) {
    throw new Error('maxWidth must be at least 1')
  }
  const png = await captureScreenshot([nv], nv.backgroundColor)
  if (!png) {
    throw new Error('The scene is not on screen')
  }
  const mimeType = 'image/png' as const
  const picture = await createImageBitmap(new Blob([png], { type: mimeType }))
  const { width, height } = picture
  if (width <= maxWidth) {
    picture.close()
    return { data: png, mimeType, width, height }
  }
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(maxWidth)
  canvas.height = Math.max(1, Math.round((height * canvas.width) / width))
  canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mimeType))
  if (!blob) {
    throw new Error('Could not encode the screenshot as PNG')
  }
  const data = new Uint8Array(await blob.arrayBuffer())
  return { data, mimeType, width: canvas.width, height: canvas.height }
}

const EDIT_EVENTS = [
  'documentLoaded',
  'volumeLoaded',
  'volumeRemoved',
  'volumeUpdated',
  'meshLoaded',
  'meshRemoved',
  'meshUpdated',
  'signalLoaded',
  'signalRemoved',
  'volumeOrderChanged',
  'drawingChanged',
  'annotationChanged',
  'clipPlaneChange',
  'frameChange',
  'colormapAdded',
  'change',
]

/** The settings that a saved scene holds, without the camera and the crosshair. */
function savedSettings(nv: ExtendedNiivue): string {
  const { layout, ui, volume, mesh, draw, interaction, annotation, scene } = nv.model
  const { gamma, backgroundColor, clipPlaneColor, isClipPlaneCutaway } = scene
  return JSON.stringify([
    [layout, ui, volume, mesh, draw, interaction, annotation],
    [gamma, backgroundColor, clipPlaneColor, isClipPlaneCutaway],
  ])
}

function listenTo<E extends ViewerEvent>(
  nv: ExtendedNiivue,
  event: E,
  cb: (payload: ViewerEventMap[E]) => void,
): () => void {
  const names = event === 'locationChanged' ? ['locationChange'] : EDIT_EVENTS
  let settings = event === 'documentChanged' ? savedSettings(nv) : ''
  const listener = (e: Event) => {
    if (e.type === 'change') {
      // Also reports the camera, and a property set to what it was.
      const before = settings
      settings = savedSettings(nv)
      if (settings === before) {
        return
      }
    }
    const payload =
      event === 'locationChanged'
        ? toSceneLocation(nv, (e as CustomEvent<NiiVueLocation>).detail)
        : { scene: sceneIdOf(nv) }
    cb(payload as ViewerEventMap[E])
  }
  names.forEach((name) => nv.addEventListener(name, listener))
  return () => names.forEach((name) => nv.removeEventListener(name, listener))
}

/**
 * The commands on open scenes for any GUI that follows its NiiVue instances:
 * they act on the instances, so the GUI itself needs no code for them.
 */
export function createSceneCommands(
  shown: ShownScenes,
): SceneCommands & Pick<ViewerCommands, 'getDocument' | 'on'> {
  const find = (options?: SceneOption) => findScene(shown.viewers(), options)
  return {
    async describeScenes() {
      const active = shown.active()
      return shown.viewers().map((nv) => ({
        scene: sceneIdOf(nv),
        isActive: nv === active,
        volumes: nv.volumes.map(({ name, dimsRAS, nFrame4D = 1 }) => ({
          name,
          dims: [...Array.from(dimsRAS ?? []).slice(1, 4), ...(nFrame4D > 1 ? [nFrame4D] : [])],
        })),
        meshes: nv.meshes.map(({ name }) => ({ name: name ?? '' })),
        ...(nv.loadError ? { error: nv.loadError } : {}),
      }))
    },
    async getView(options) {
      return getView(find(options))
    },
    async setView(view, options) {
      const nv = find(options)
      setView(nv, view)
      await nextLayout()
      return getView(nv)
    },
    async readVoxel(options) {
      return readVoxel(find(options), options?.at)
    },
    async screenshot(options) {
      const nv = find(options)
      const id = sceneIdOf(nv)
      const picture = await screenshot(nv, options?.maxWidth)
      if (sceneIdOf(nv) !== id) {
        throw new Error(`There is no scene ${id} any more, its image was replaced`)
      }
      return picture
    },
    async getDocument(options) {
      return find(options).serializeDocument()
    },
    on(event, cb): Disposable {
      if (event === 'ready') {
        // A viewer that has commands takes them.
        queueMicrotask(() => cb(undefined as never))
        return { dispose() {} }
      }
      let stops: (() => void)[] = []
      const unlisten = () => stops.forEach((stop) => stop())
      const unwatch = shown.watch((viewers) => {
        unlisten()
        stops = viewers.map((nv) => listenTo(nv, event, cb))
      })
      return {
        dispose() {
          unwatch()
          unlisten()
        },
      }
    },
  }
}
