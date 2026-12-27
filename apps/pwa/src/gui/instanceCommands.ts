import {
  isNvdFile,
  type Disposable,
  type ExtendedNiivue,
  type ViewerCommands,
  type ViewerEvent,
  type ViewerEventMap,
} from '@niivue/react'

/**
 * The host commands for any GUI that follows the events of one NiiVue instance:
 * they act on the instance, so the GUI itself needs no code for them.
 */
export function instanceCommands(nv: ExtendedNiivue): ViewerCommands {
  return {
    async applyDocument(doc) {
      await nv.loadDocument(new File([new Uint8Array(doc)], 'document.nvd'))
    },
    async getDocument() {
      return nv.serializeDocument()
    },
    async openFiles(files, { add = false } = {}) {
      for (const [i, file] of files.entries()) {
        const source = 'url' in file ? file.url : new File([file.data], file.name)
        if (isNvdFile(file.name)) {
          await nv.loadDocument(source)
          continue
        }
        const before = new Set<unknown>([...nv.volumes, ...nv.meshes, ...nv.signals])
        const isAdded = (item: unknown) => !before.has(item)
        const isReplacing = !add && i === 0
        await (isReplacing ? nv.loadImage(source) : nv.addImage(source))
        // NiiVue only logs a mesh it cannot read.
        if (![...nv.volumes, ...nv.meshes, ...nv.signals].some(isAdded)) {
          throw new Error(`${file.name} could not be read`)
        }
        // It replaces volumes by volumes and meshes by meshes only.
        if (isReplacing && !nv.volumes.some(isAdded)) {
          await nv.removeAllVolumes()
        }
        if (isReplacing && !nv.meshes.some(isAdded)) {
          await nv.removeAllMeshes()
        }
      }
    },
    async getSettings() {
      return {
        crosshair: nv.crosshairWidth > 0,
        interpolation: !nv.volumeIsNearestInterpolation,
        colorbar: nv.isColorbarVisible,
        radiological: nv.isRadiological,
      }
    },
    async setSettings({ crosshair, interpolation, colorbar, radiological }) {
      // Keeps the width of a crosshair that is already shown.
      if (crosshair !== undefined && crosshair !== nv.crosshairWidth > 0) {
        nv.crosshairWidth = Number(crosshair)
      }
      if (interpolation !== undefined) {
        nv.volumeIsNearestInterpolation = !interpolation
      }
      if (colorbar !== undefined) {
        nv.isColorbarVisible = colorbar
      }
      if (radiological !== undefined) {
        nv.isRadiological = radiological
      }
    },
    on(event, cb) {
      return onInstanceEvent(nv, event, cb)
    },
  }
}

const EDIT_EVENTS = [
  'documentLoaded',
  'volumeLoaded',
  'volumeRemoved',
  'volumeUpdated',
  'meshLoaded',
  'meshRemoved',
  'meshUpdated',
  'sliceTypeChange',
] as const

/** Subscribe to a protocol event on one NiiVue instance. */
export function onInstanceEvent<E extends ViewerEvent>(
  nv: ExtendedNiivue,
  event: E,
  cb: (payload: ViewerEventMap[E]) => void,
): Disposable {
  const notify = (payload: unknown) => cb(payload as ViewerEventMap[E])
  if (event === 'ready') {
    queueMicrotask(() => notify(undefined))
  }
  const names: readonly string[] =
    event === 'locationChanged'
      ? ['locationChange']
      : event === 'documentChanged'
        ? EDIT_EVENTS
        : []
  let sliceType = nv.sliceType
  const listener = (e: Event) => {
    // NiiVue reports the view also when it is set to what it was.
    if (e.type === 'sliceTypeChange' && nv.sliceType === sliceType) {
      return
    }
    sliceType = nv.sliceType
    notify(event === 'locationChanged' ? (e as CustomEvent).detail.string : undefined)
  }
  names.forEach((name) => nv.addEventListener(name, listener))
  return {
    dispose: () => names.forEach((name) => nv.removeEventListener(name, listener)),
  }
}
