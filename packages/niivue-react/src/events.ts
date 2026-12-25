import NiiVue, { DRAG_MODE, SLICE_TYPE } from '@niivue/niivue'
import { Signal } from '@preact/signals'
import { AppProps } from './components/AppProps'
import { DocumentSource, isNvdFile, isWebUrl } from './document'
import { readyStateManager } from './readyState'
import { NiiVueSettings } from './settings'
import {
  buildImageMessageBodies,
  isImageType,
  isLabelFileName,
  isMeshLayerType,
  isMhaName,
  showLabelColors,
  volumeName,
} from './utility'
import { fileNameOfUrl, loadableSource, mhaWithTransform } from './webviewResource'

/**
 * Increments a global counter used by E2E tests to know when an image or
 * overlay has finished loading. Both NiiVueCanvas (addImage path) and the
 * overlay message handlers (overlay / addMeshOverlay paths) call this so that
 * `waitForImageLoad` in tests works for all load types.
 */
/**
 * Detach NiiVue's own window keydown listener.
 *
 * v1 still ships built-in hotkeys (`NVControlBase`'s handler binds to *window*,
 * not the canvas) and 'c' there advances `currentClipPlaneIndex` on the focused
 * instance. The app's useKeyboardShortcuts hook already advances it for every
 * selected canvas, so leaving both bound makes one press count twice - the
 * regression in niivue/niivue-vscode#224. The app is the single source of truth
 * for shortcuts, so NiiVue's listener comes off once attach has installed it.
 */
export function removeBuiltinKeyHandler(nv: NiiVue): void {
  const handler = (nv as unknown as { _eventListeners?: { keydown?: EventListener } })
    ._eventListeners?.keydown
  if (handler) {
    window.removeEventListener('keydown', handler)
  }
}

export function notifyImageLoaded() {
  const w = window as any
  w.__niivue = w.__niivue || {}
  w.__niivue.loadedCount = (w.__niivue.loadedCount ?? 0) + 1
}

export async function handleMessage(message: any, appProps: AppProps) {
  const { nvArray, sliceType, settings } = appProps
  const { type, body } = message

  switch (type) {
    case 'addMeshOverlay':
    case 'addMeshCurvature':
    case 'replaceMeshOverlay':
      {
        const target = nvArray.value[body.index]
        const replaced = type === 'replaceMeshOverlay' ? target.meshes[0]?.layers.pop() : undefined
        let isAdded = false
        try {
          await forEachOverlay(target, body, async (item) => {
            await addMeshOverlay(target, item, type, settings.value)
            isAdded = true
          })
        } finally {
          if (replaced && !isAdded) target.meshes[0]?.layers.push(replaced)
          nvArray.value = [...nvArray.value] // also shows what loaded before a failure
        }
      }
      break
    case 'overlay':
    case 'replaceOverlay':
      {
        const index = body.index >= 0 ? body.index : nvArray.value.length - 1
        if (index >= 0 && index < nvArray.value.length) {
          const target = nvArray.value[index]
          const replaced =
            type === 'replaceOverlay' && target.volumes.length > 1
              ? target.volumes[target.volumes.length - 1]
              : undefined
          let isAdded = false
          try {
            await forEachOverlay(target, body, async (item) => {
              await addOverlay(target, item, settings.value)
              isAdded = true
              syncMrsiSignals(target)
            })
          } finally {
            const replacedIndex = replaced && isAdded ? target.volumes.indexOf(replaced) : -1
            if (replacedIndex > 0) {
              await target.removeVolume(replacedIndex)
              syncMrsiSignals(target)
            }
            nvArray.value = [...nvArray.value]
          }
        }
      }
      break
    case 'addImage':
      {
        const nv = getUnitinializedNvInstance(nvArray)
        nv.uri = body.uri
        nv.isNew = false
        if (body.loadError) {
          // Surface the error in the existing on-canvas error overlay
          // (Volume.tsx) instead of attempting a doomed load.
          nv.loadError = body.loadError
          notifyImageLoaded()
        } else if (typeof body.uri === 'string' && isNvdFile(body.uri)) {
          // A scene document opened like an image: from a host's file browser
          // or open dialog, an OS launch, a URL parameter or a drop on a tile.
          nv.documentData = body.data
            ? { name: body.uri, data: body.data, url: isWebUrl(body.uri) ? body.uri : undefined }
            : { name: body.uri, url: body.uri }
        } else {
          nv.body = body
        }
      }
      break
    case 'loadDocument':
      {
        // Import a NiiVue scene document (.nvd) into a fresh canvas. The actual
        // nv.loadDocument call is deferred to NiiVueCanvas, which fires once the
        // canvas (and its GL context) is attached - mirroring the addImage path.
        // The message carries the document's bytes, CBOR or JSON.
        const nv = getUnitinializedNvInstance(nvArray)
        const name = body.name || 'document.nvd'
        nv.uri = name
        nv.isNew = false
        nv.documentData = { name, data: body.document }
      }
      break
    case 'initCanvas':
      {
        initCanvas(appProps, body.n)
      }
      break
    case 'debugRequest':
      {
        handleDebugMessage(body, appProps)
      }
      break
    default:
      return false // Message not handled
  }

  nvArray.value = [...nvArray.value] // triggers rerender after each received message
  return true // Message was handled
}

export function listenToMessages(appProps: AppProps) {
  const { nvArray, sliceType, settings } = appProps
  window.addEventListener('message', (e: any) => {
    handleMessage(e.data, appProps).catch((error) => console.error('Message failed:', error))
  })
  readyStateManager.setEventListenerReady()
  addImageFromURLParams()
}

function handleDebugMessage(body: any, appProps: AppProps) {
  // sending arrays is fine, dataBuffer does not work
  // sending objects only works with one element inside
  const { nvArray } = appProps
  switch (body) {
    case 'getNCanvas':
      {
        window.postMessage({
          type: 'debugAnswer',
          body: nvArray.value.length,
        })
      }
      break
    case 'getMinMaxOfFirstImage':
      {
        window.postMessage({
          type: 'debugAnswer',
          body: [nvArray.value[0].volumes[0].calMin, nvArray.value[0].volumes[0].calMax],
        })
      }
      break
    case 'getNVolumes':
      {
        window.postMessage({
          type: 'debugAnswer',
          body: nvArray.value[0].volumes.length,
        })
      }
      break
    case 'getSliceType':
      {
        window.postMessage({
          type: 'debugAnswer',
          body: appProps.sliceType.value,
        })
      }
      break
    case 'getInterpolation':
      {
        window.postMessage({
          type: 'debugAnswer',
          body: appProps.settings.value.interpolation,
        })
      }
      break
  }
}

export function openImageFromURL(uri: string) {
  window.postMessage({
    type: 'addImage',
    body: {
      data: '',
      uri,
    },
  })
}

export function addImageFromURLParams() {
  const urlParams = new URLSearchParams(window.location.search)
  const imageURLs = urlParams.get('images')?.split(',') ?? []
  if (imageURLs.length === 0) {
    return
  }
  window.postMessage({
    type: 'initCanvas',
    body: { n: imageURLs.length },
  })
  imageURLs.forEach(async (url) => {
    // A scene document is fetched by its canvas, which resolves the document's
    // relative links against its final URL. The absolute form keeps a relative
    // URL with a query recognizable as a document.
    let absolute = url
    try {
      absolute = new URL(url, window.location.href).href
    } catch {
      // Not a URL; fetch reports it below.
    }
    if (isNvdFile(absolute)) {
      window.postMessage({ type: 'addImage', body: { data: '', uri: absolute } })
      return
    }
    try {
      const data = await (await fetch(url)).arrayBuffer()
      const body: Record<string, unknown> = { data, uri: url }
      if (/\.(mhd|nhdr)$/i.test(url)) {
        const text = new TextDecoder().decode(data)
        const match = text.match(/^(?:ElementDataFile\s*=|data ?file:)\s*(.+)$/im)
        const rawValue = match?.[1].trim().replace(/^["']|["']$/g, '') ?? ''
        if (rawValue && rawValue.toUpperCase() !== 'LOCAL') {
          const basename = rawValue.replace(/\\/g, '/').split('/').pop()
          if (basename) {
            const rawUrl = url.replace(/[^/]+$/, basename)
            try {
              const resp = await fetch(rawUrl)
              if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
              body.pairedData = await resp.arrayBuffer()
            } catch (err) {
              console.warn(`Failed to fetch paired raw file ${rawUrl}:`, err)
              body.loadError = `Missing paired data file "${basename}" at ${rawUrl}. This is a detached format and requires its referenced voxel file.`
            }
          }
        }
      }
      window.postMessage({ type: 'addImage', body })
    } catch (err) {
      console.error(`Failed to load image from URL ${url}:`, err)
    }
  })
}

/**
 * Split an overlay message with several files (`uri` and `data` arrays) into one
 * item per file. Several .label files stay one item, so they share one layer
 * with a color per label; it comes last and is drawn on top.
 */
function overlayItems(body: any): any[] {
  if (!Array.isArray(body.uri)) return [body]
  const files = body.uri.map((uri: string, i: number) => ({ ...body, uri, data: body.data?.[i] }))
  const labels = files.filter((file: any) => isLabelFileName(file.uri))
  if (labels.length < 2) return files
  return [
    ...files.filter((file: any) => !isLabelFileName(file.uri)),
    { ...body, uri: labels.map((l: any) => l.uri), data: labels.map((l: any) => l.data) },
  ]
}

/** The file name in a path or URL, for messages. */
function displayName(uri: string): string {
  let path = uri.split(/[?#]/)[0]
  try {
    path = decodeURIComponent(path)
  } catch {
    // Not valid percent-encoding; keep the name as it is.
  }
  return path.split(/[/\\]/).pop() ?? ''
}

function overlayErrorPrefix(uri: string | string[]): string {
  return `Could not add ${[uri].flat().map(String).map(displayName).join(', ')}: `
}

/** Remove the messages about these overlays from the tile. */
export function clearOverlayErrors(nv: ExtendedNiivue, uris: (string | string[])[]) {
  const prefixes = uris.map(overlayErrorPrefix)
  nv.overlayErrors = nv.overlayErrors.filter(
    (message) => !prefixes.some((prefix) => message.startsWith(prefix)),
  )
}

/**
 * Add the message's overlays in order. One that fails does not stop the others;
 * the tile shows the reason until it is dismissed or the file is added again.
 */
async function forEachOverlay(nv: ExtendedNiivue, body: any, add: (item: any) => Promise<void>) {
  const errors: unknown[] = []
  for (const item of overlayItems(body)) {
    clearOverlayErrors(nv, [item.uri])
    try {
      await add(item)
      notifyImageLoaded()
    } catch (error) {
      errors.push(error)
      const reason = error instanceof Error ? error.message : String(error)
      clearOverlayErrors(nv, [item.uri]) // the same file may have failed in the meantime
      nv.overlayErrors = [...nv.overlayErrors, overlayErrorPrefix(item.uri) + reason]
    }
  }
  errors.slice(1).forEach((error) => console.error('Failed to add overlay:', error))
  if (errors.length > 0) throw errors[0]
}

interface LayerOptions {
  opacity?: number
  colormap?: string
  calMin?: number
  calMax?: number
}

async function addMeshOverlay(nv: NiiVue, item: any, type: string, settings: NiiVueSettings) {
  if (nv.meshes.length === 0) {
    return
  }

  const a = getLayerDefaults(type, settings)
  const url = Array.isArray(item.uri)
    ? await Promise.all(item.uri.map((uri: string, i: number) => layerFile(uri, item.data?.[i])))
    : await layerFile(item.uri, item.data)
  // v1: load the layer through the controller (meshIndex 0 here - uses nv.meshes[0]).
  // addMeshLayer parses the buffer, appends the layer, and updates the mesh
  // internally, so the manual readLayer/push/updateMesh dance is gone. Without a
  // `colormapNegative` the reader picks it, e.g. for a .label with negative values.
  // Set before addMeshLayer so its internal refresh picks up the flag.
  nv.isColorbarVisible = true
  await nv.addMeshLayer(0, {
    url,
    name: Array.isArray(item.uri) ? undefined : item.uri,
    opacity: a.opacity,
    colormap: a.colormap,
    calMin: a.calMin,
    calMax: a.calMax,
  })

  const layerNumber = nv.meshes[0].layers.length - 1
  if (type === 'addMeshCurvature') {
    await nv.setMeshLayerProperty(0, layerNumber, { isColorbarVisible: false })
  }
}

/** Surface data as a File, from its bytes or else its URL. */
async function layerFile(uri: string, data: any): Promise<File> {
  if (!data) {
    const response = await fetch(uri)
    if (!response.ok) {
      throw new Error(`Load mesh overlay error! status: ${response.status}`)
    }
    data = await response.arrayBuffer()
  }
  // NiiVue picks the reader by the extension, which a query would hide, and shows
  // the name of a .label in the legend.
  const name = /^[a-z][\w+.-]*:\/\//i.test(uri) ? fileNameOfUrl(uri) : uri.split(/[?#]/)[0]
  return new File([toBlobPart(data)], name)
}

function getLayerDefaults(type: string, settings: NiiVueSettings) {
  const a: LayerOptions = {}
  switch (type) {
    case 'addMeshCurvature':
      {
        a.opacity = 0.7
        a.colormap = 'gray'
        a.calMin = 0.3
        a.calMax = 0.5
      }
      break
    case 'addMeshOverlay':
    case 'replaceMeshOverlay':
      {
        a.opacity = 0.7
        a.colormap = settings?.defaultMeshOverlayColormap || 'hsv'
      }
      break
  }
  return a
}

async function addOverlay(nv: NiiVue, item: any, settings: NiiVueSettings) {
  if (Array.isArray(item.uri) || isLabelFileName(item.uri)) {
    if (nv.meshes.length === 0) {
      throw new Error('Open a surface before adding .label files')
    }
    await addMeshOverlay(nv, item, 'addMeshOverlay', settings)
  } else if (isImageType(item.uri)) {
    const overlayColormap = item.colormap || settings?.defaultOverlayColormap || 'redyell'
    const overlayOpacity = item.opacity ?? settings?.defaultOverlayOpacity ?? 0.5
    // v1: addVolume takes the load options directly. `url` is string | File.
    // No data (empty string / undefined) means load from the URL (item.uri); a
    // non-empty string is itself a URL/path; in-memory bytes wrap in a File.
    const source = !item.data
      ? await loadableSource(item.uri)
      : typeof item.data === 'string'
        ? item.data
        : new File([toBlobPart(item.data)], item.uri)
    const url = isMhaName(item.uri) ? await mhaWithTransform(source) : source
    const name = volumeName(item.uri)
    await nv.addVolume({
      url,
      name,
      colormap: overlayColormap,
      opacity: overlayOpacity,
    })
    // By name: another overlay may have been added meanwhile.
    const index = nv.volumes.map((v) => v.name).lastIndexOf(name)
    if (!item.colormap) await showLabelColors(nv, index)
  } else if (isMeshLayerType(item.uri) && nv.meshes.length > 0) {
    // Surface data (.annot, .curv, ...) is a layer of the shown surface, not a mesh.
    await addMeshOverlay(nv, item, 'addMeshOverlay', settings)
  } else {
    const url = item.data
      ? new File([toBlobPart(item.data)], item.uri)
      : await loadableSource(item.uri)
    // NiiVue logs a mesh it cannot read and adds nothing.
    const before = new Set(nv.meshes)
    await nv.addMesh({ url, name: item.uri })
    if (!nv.meshes.some((mesh) => !before.has(mesh) && mesh.name === item.uri)) {
      throw new Error('The file could not be read')
    }
  }
}

// NiiVue's File/Blob wrapping needs a real BlobPart. ArrayBuffers and TypedArray
// views pass through; a plain number[] (some postMessage bridges serialize
// buffers this way) is repacked into a Uint8Array.
function toBlobPart(data: ArrayBuffer | ArrayBufferView | number[]): BlobPart {
  if (Array.isArray(data)) return new Uint8Array(data)
  return data as BlobPart
}

/** Read files and post them as overlays of a canvas, in one message. */
export async function postOverlays(files: File[], type: string, index: number) {
  const data = await Promise.all(files.map((file) => file.arrayBuffer()))
  const uri = files.map((file) => file.name)
  const body = files.length === 1 ? { data: data[0], uri: uri[0], index } : { data, uri, index }
  window.postMessage({ type, body })
}

export function addOverlayEvent(imageIndex: number, type: string) {
  if (typeof vscode === 'object') {
    vscode.postMessage({
      type: 'addOverlay',
      body: { type, index: imageIndex },
    })
  } else {
    const input = document.createElement('input')
    input.type = 'file'
    // Several .label files make one layer with a color per label.
    input.multiple = type === 'addMeshOverlay'

    input.onchange = async (e) => {
      const files = Array.from((e.target as HTMLInputElement)?.files ?? [])
      if (files.length > 0) await postOverlays(files, type, imageIndex)
    }
    input.click()
  }
}

export function addImagesEvent() {
  if (typeof vscode === 'object') {
    vscode.postMessage({ type: 'addImages' })
  } else {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    // input.accept = imageFileTypes;

    input.onchange = async (e) => {
      const files = Array.from((e.target as HTMLInputElement)?.files ?? [])
      if (files.length === 0) return
      // Scene documents (.nvd) load a whole scene; route them to the document
      // importer and let the rest flow through the image pipeline.
      for (const file of files.filter((f) => isNvdFile(f.name))) {
        await postDocument(file)
      }
      const imageFiles = files.filter((f) => !isNvdFile(f.name))
      if (imageFiles.length === 0) return
      const bodies = await buildImageMessageBodies(imageFiles)
      if (bodies.length === 0) return
      window.postMessage({
        type: 'initCanvas',
        body: { n: bodies.length },
      })
      for (const body of bodies) {
        window.postMessage({ type: 'addImage', body })
      }
    }
    input.click()
  }
}

/** Import a picked or dropped scene document file into a fresh canvas. */
export async function postDocument(file: File) {
  try {
    const document = new Uint8Array(await file.arrayBuffer())
    window.postMessage({ type: 'loadDocument', body: { document, name: file.name } })
  } catch (err) {
    console.error(`Failed to read .nvd file ${file.name}:`, err)
  }
}

/**
 * Pick a NiiVue scene document (.nvd, .nvd.json) and import it into a fresh
 * canvas. Webview hosts show their own dialog, which browses the workspace
 * (also a remote one), and send the file back like an image.
 */
export function loadDocumentEvent() {
  if (typeof vscode === 'object') {
    vscode.postMessage({ type: 'openDocument' })
    return
  }
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.nvd,.json'

  input.onchange = async (e) => {
    const file = (e.target as HTMLInputElement)?.files?.[0]
    if (file) {
      await postDocument(file)
    }
  }

  input.click()
}

export function addDcmFolderEvent() {
  if (typeof vscode === 'object') {
    vscode.postMessage({ type: 'addDcmFolder' })
  } else {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = false
    input.webkitdirectory = true

    input.onchange = async (e) => {
      const files = Array.from((e.target as HTMLInputElement).files ?? [])
      const data = await Promise.all(files.map((file) => file.arrayBuffer()))
      window.postMessage({
        type: 'addImage',
        body: {
          data: data,
          uri: files.map((file) => file.name),
        },
      })
    }

    input.click()
  }
}

export function initCanvas(props: AppProps, n = 1) {
  const { nvArray, sliceType } = props
  if (nvArray.value.length === 0 && n > 1) {
    sliceType.value = SLICE_TYPE.AXIAL
  }
  growNvArrayBy(nvArray, n)
}

function getUnitinializedNvInstance(nvArray: Signal<ExtendedNiivue[]>) {
  const nv = nvArray.value.find((nv) => nv.isNew)
  if (nv) {
    return nv
  }
  growNvArrayBy(nvArray, 1)
  return nvArray.value[nvArray.value.length - 1]
}

export class ExtendedNiivue extends NiiVue {
  constructor(opts: any) {
    super(opts)
  }
  isNew = true
  isLoaded = false
  isLoading = false // Prevent duplicate loadVolume calls during re-renders
  attached: Promise<void> | null = null // set by NiiVueCanvas; loads await it
  loadError = ''
  overlayErrors: string[] = [] // overlays that failed; the image stays
  uri = ''
  key = NaN
  body = null
  documentData: DocumentSource | null = null // pending .nvd import, consumed by NiiVueCanvas
  onVolumeUpdated = () => { }
  onFrameUpdate = (frame: number) => { }
  // v1: cross-canvas pan/3D sync is handled natively by `nv.broadcastTo(targets)`
  // (Container.tsx/syncVolumes wires it), so the old per-canvas mouse-move sync
  // override is gone. The 4D `setFrame4D` override is gone too: NiiVueCanvas
  // listens to the native `'frameChange'` event and forwards it to `onFrameUpdate`,
  // which fires for every frame change (internal or caller-driven), not just ours.
}

/**
 * NiiVue loads a complex NIfTI-MRS volume as a 3D map and keeps its FID aside;
 * the crosshair voxel's spectrum reaches the graph only through a signal. Keep
 * one per MRSI volume and drop those whose volume was removed.
 */
export function syncMrsiSignals(nv: ExtendedNiivue) {
  const volumeIds = new Set(nv.volumes.map((v) => v.id))
  for (let i = nv.signals.length - 1; i >= 0; i--) {
    const target = nv.signals[i].attachedToId
    if (target && !volumeIds.has(target)) nv.removeSignal(i)
  }
  const attached = new Set(nv.signals.map((s) => s.attachedToId))
  for (const volume of nv.volumes) {
    if (volume.complexFID && volume.mrsMeta && volume.id && !attached.has(volume.id)) {
      nv.addMrsiSignal(volume.id)
    }
  }
}

function growNvArrayBy(nvArray: Signal<NiiVue[]>, n: number) {
  for (let i = 0; i < n; i++) {
    const nv = new ExtendedNiivue({
      // v1 made crosshair its own drag mode and the default for the primary
      // (left) button. Mapping the old `contrast` value here suppressed it, so
      // left-click/drag no longer moved the crosshair (regression vs 0.x). Keep
      // crosshair on the left button; windowing stays on the right button via
      // NiiVue's default secondaryDragMode.
      primaryDragMode: DRAG_MODE.crosshair,
      isDragDropEnabled: false, // handled by app (Volume component)
      // A tile is only created for an image that is on its way; errors cover it.
      placeholderText: 'Loading…',
      // 'c' (cycle clip plane) and 'v' (cycle view mode) are handled by the
      // app's useKeyboardShortcuts hook, which broadcasts to every selected
      // canvas. v1.0 still binds its own hotkeys to window during attach, so
      // removeBuiltinKeyHandler takes that listener off once attached, leaving
      // the app as the single source of truth. See niivue/niivue-vscode#224.
    })
    nv.key = Math.random()
    nvArray.value = [...nvArray.value, nv]
  }
}
