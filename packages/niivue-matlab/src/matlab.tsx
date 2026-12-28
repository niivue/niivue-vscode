import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import {
  App,
  captureScreenshot,
  defaultSettings,
  handleMessage,
  initCanvas,
  listenToMessages,
  showLabelColors,
  syncMrsiSignals,
  useAppState,
} from '@niivue/react'
import type { AppProps, ExtendedNiivue } from '@niivue/react'
import { SLICE_TYPE } from '@niivue/niivue'
import type { NiiVueLocation, VolumeUpdate } from '@niivue/niivue'
import './matlab.css'

// MATLAB bridge.
//
// Control messages use the uihtml event channel (R2023a+). The Data property is
// one shared slot, so consecutive writes coalesce and all but the last are lost.
// Image bytes are fetched from files MATLAB writes beside this page.

interface MatlabEvent {
  Data: unknown
}

interface MatlabHTMLComponent {
  addEventListener: (event: string, handler: (event: MatlabEvent) => void) => void
  sendEventToMATLAB: (name: string, data: unknown) => void
}

interface CallMessage {
  id: number
  method: string
  params?: Record<string, unknown>
}

declare global {
  interface Window {
    setup: (htmlComponent: MatlabHTMLComponent) => void
  }
}

let appPropsGlobal: AppProps | null = null
let hostRef: MatlabHTMLComponent | null = null

function emit(name: string, payload: unknown) {
  hostRef?.sendEventToMATLAB('nvevent', { name, payload })
}

function reply(id: number, ok: boolean, value: unknown, error?: string) {
  hostRef?.sendEventToMATLAB('nvresult', { id, ok, value, error: error ?? '' })
}

function refresh(props: AppProps) {
  props.nvArray.value = [...props.nvArray.value]
}

/** Let the app pass a changed signal on to NiiVue, so the next call sees it. */
function appRendered() {
  return new Promise((r) => setTimeout(r, 50))
}

/** The first tile that did not fail to load. */
function usableTile(props: AppProps) {
  return props.nvArray.value.find((nv) => !nv.loadError)
}

function firstTile(props: AppProps): ExtendedNiivue {
  const nv = usableTile(props)
  if (!nv) {
    throw new Error('No image is open')
  }
  return nv
}

function volumeAt(nv: ExtendedNiivue, index: unknown) {
  const vol = nv.volumes[Number(index) - 1]
  if (!vol) {
    throw new Error(`No volume at index ${index}`)
  }
  return vol
}

/** The first usable tile, created if needed, once its GPU pipeline is attached. */
async function attachedTile(props: AppProps, timeoutMs = 20000): Promise<ExtendedNiivue> {
  let nv = usableTile(props)
  if (!nv) {
    props.nvArray.value = []
    initCanvas(props, 1)
    nv = props.nvArray.value[0]
  }
  nv.isNew = false // keeps files dropped meanwhile out of this tile
  const deadline = Date.now() + timeoutMs
  // NiiVueCanvas sets `attached` when it mounts; loads must wait for the promise.
  while (!nv.attached) {
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for the NiiVue canvas to attach')
    }
    await new Promise((r) => setTimeout(r, 10))
  }
  await nv.attached
  return nv
}

/** Load into the first tile, and close a tile the failed load left empty. */
async function loadIntoFirstTile<T>(
  props: AppProps,
  load: (nv: ExtendedNiivue) => Promise<T>,
): Promise<T> {
  const nv = await attachedTile(props)
  try {
    const result = await load(nv)
    syncMrsiSignals(nv)
    nv.isLoaded = true
    return result
  } finally {
    closeIfEmpty(props, nv)
    refresh(props)
  }
}

function closeIfEmpty(props: AppProps, nv: ExtendedNiivue) {
  if (nv.volumes.length === 0 && nv.meshes.length === 0) {
    props.nvArray.value = props.nvArray.value.filter((other) => other !== nv)
  }
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url)
  if (!res.ok) {
    throw new Error(
      `Could not read ${url} (HTTP ${res.status}). MATLAB only serves an ` +
        `allowlisted set of extensions from the viewer folder; the host writes .bin.`,
    )
  }
  return res.arrayBuffer()
}

function volumeSummary(nv: ExtendedNiivue, index: number) {
  const vol = volumeAt(nv, index)
  // null rather than undefined: JSON drops undefined, and MATLAB would see a
  // missing struct field.
  const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : null)
  return {
    index,
    name: vol.name ?? '',
    dims: Array.from(vol.hdr.dims).slice(1, 5),
    pixDims: Array.from(vol.hdr.pixDims).slice(1, 5),
    calMin: num(vol.calMin),
    calMax: num(vol.calMax),
    colormap: vol.colormap ?? '',
    opacity: num(vol.opacity) ?? 1,
    nFrame4D: num(vol.nFrame4D) ?? 1,
  }
}

const lastLocations = new WeakMap<ExtendedNiivue, NiiVueLocation>()
const boundTiles = new WeakSet<ExtendedNiivue>()

function bindLocation(nv: ExtendedNiivue) {
  if (boundTiles.has(nv)) {
    return
  }
  boundTiles.add(nv)
  nv.addEventListener('locationChange', (e) => lastLocations.set(nv, e.detail))
  nv.createOnLocationChange()
}

function sameSpot(a: ArrayLike<number>, b: ArrayLike<number>) {
  return [0, 1, 2].every((i) => Math.abs(a[i] - b[i]) < 1e-3)
}

/** Position, voxel and intensities; the last two only while they match the position. */
function locationPayload(nv: ExtendedNiivue) {
  bindLocation(nv)
  const mm = Array.from(nv.getCrosshairPos())
  const last = lastLocations.get(nv)
  if (!last || !sameSpot(last.mm, mm)) {
    return { mm, vox: [], values: [] }
  }
  return {
    mm,
    vox: Array.from(last.vox),
    values: last.values.map(({ name, value, label }) => ({ name, value, label: label ?? '' })),
  }
}

const LAYOUTS: Record<string, number> = {
  axial: SLICE_TYPE.AXIAL,
  coronal: SLICE_TYPE.CORONAL,
  sagittal: SLICE_TYPE.SAGITTAL,
  multiplanar: SLICE_TYPE.MULTIPLANAR,
  render: SLICE_TYPE.RENDER,
}

type Params = Record<string, unknown>

function displayOptions(p: Params): VolumeUpdate {
  const opts: VolumeUpdate = {}
  if (typeof p.colormap === 'string') {
    opts.colormap = p.colormap
  }
  if (typeof p.opacity === 'number') {
    opts.opacity = p.opacity
  }
  if (typeof p.calMin === 'number') {
    opts.calMin = p.calMin
  }
  if (typeof p.calMax === 'number') {
    opts.calMax = p.calMax
  }
  return opts
}

const methods: Record<string, (p: Params, props: AppProps) => Promise<unknown>> = {
  async loadVolume(p, props) {
    const name = String(p.name)
    // The real filename, not the .bin MATLAB wrote: NiiVue picks its reader by it.
    const file = new File([await fetchBytes(String(p.url))], String(p.file))
    const summary = await loadIntoFirstTile(props, async (nv) => {
      const before = nv.volumes.length
      await nv.addVolume({ url: file, name, ...displayOptions(p) })
      if (nv.volumes.length === before) {
        throw new Error(`Could not read ${name}`)
      }
      if (!p.colormap) {
        await showLabelColors(nv, nv.volumes.length - 1)
      }
      return volumeSummary(nv, nv.volumes.length)
    })
    emit('volumeLoaded', summary)
    return summary
  },

  async openTiles(p, props) {
    // MATLAB sends a one-element array as the bare element.
    const items = [p.items].flat() as { url: string; name: string }[]
    const buffers = []
    for (const item of items) {
      buffers.push(await fetchBytes(item.url))
    }

    props.nvArray.value = []
    initCanvas(props, items.length)
    for (const [i, item] of items.entries()) {
      await handleMessage({ type: 'addImage', body: { data: buffers[i], uri: item.name } }, props)
    }

    const deadline = Date.now() + 120000
    const isSettled = (nv: ExtendedNiivue) => nv.isLoaded || nv.loadError !== ''
    while (!props.nvArray.value.every(isSettled)) {
      if (Date.now() > deadline) {
        const settled = props.nvArray.value.filter(isSettled).length
        throw new Error(`Only ${settled} of ${items.length} images loaded before the timeout`)
      }
      await new Promise((r) => setTimeout(r, 50))
    }

    const tiles = props.nvArray.value
    return {
      tiles: tiles.length,
      names: tiles.map((nv) => nv.uri),
      failed: tiles.flatMap((nv, i) => (nv.loadError ? [i + 1] : [])),
      dropped: tiles.flatMap((nv, i) =>
        nv.canvas?.getContext('webgl2')?.isContextLost() ? [i + 1] : [],
      ),
    }
  },

  async loadMesh(p, props) {
    const name = String(p.name)
    // NiiVue takes the mesh reader from this name too.
    const file = new File([await fetchBytes(String(p.url))], String(p.file))
    return loadIntoFirstTile(props, async (nv) => {
      const before = nv.meshes.length
      await nv.addMesh({ url: file, name })
      // NiiVue only logs a mesh it cannot read.
      if (nv.meshes.length === before) {
        throw new Error(`Could not read ${name}`)
      }
      return { index: nv.meshes.length }
    })
  },

  async setVolumeOptions(p, props) {
    const nv = firstTile(props)
    volumeAt(nv, p.index)
    const index = Number(p.index)
    await nv.setVolume(index - 1, displayOptions(p))
    refresh(props)
    return volumeSummary(nv, index)
  },

  async removeVolume(p, props) {
    const nv = firstTile(props)
    volumeAt(nv, p.index)
    await nv.removeVolume(Number(p.index) - 1)
    syncMrsiSignals(nv)
    const count = nv.volumes.length
    closeIfEmpty(props, nv)
    refresh(props)
    return { count }
  },

  async clear(_p, props) {
    props.nvArray.value = []
    props.location.value = ''
    return { count: 0 }
  },

  async setCrosshair(p, props) {
    const nv = firstTile(props)
    const mm = p.mm as [number, number, number]
    // Every tile: the tiles broadcast to each other, so a position set on one
    // could be overwritten by another broadcasting its own.
    for (const tile of props.nvArray.value) {
      if (tile.isLoaded) {
        tile.setCrosshairPos(mm)
      }
    }
    return locationPayload(nv)
  },

  async getCrosshair(_p, props) {
    return locationPayload(firstTile(props))
  },

  async getVolumeInfo(p, props) {
    return volumeSummary(firstTile(props), Number(p.index))
  },

  async count(_p, props) {
    const nv = usableTile(props)
    return { volumes: nv?.volumes.length ?? 0, meshes: nv?.meshes.length ?? 0 }
  },

  async setLayout(p, props) {
    const layout = String(p.layout)
    if (!(layout in LAYOUTS)) {
      throw new Error(`Unknown layout "${layout}"`)
    }
    props.sliceType.value = LAYOUTS[layout]
    await appRendered()
    return { layout }
  },

  async getLayout(_p, props) {
    const entry = Object.entries(LAYOUTS).find(([, type]) => type === props.sliceType.value)
    return { layout: entry?.[0] ?? '' }
  },

  async setOptions(p, props) {
    // Through the app's settings, which the tiles re-apply to NiiVue.
    const settings = { ...props.settings.value }
    if (typeof p.crosshair === 'boolean') {
      settings.showCrosshairs = p.crosshair
    }
    if (typeof p.radiological === 'boolean') {
      settings.radiologicalConvention = p.radiological
    }
    if (typeof p.colorbar === 'boolean') {
      settings.colorbar = p.colorbar
    }
    props.settings.value = settings
    await appRendered()
    return {}
  },

  async setFrame(p, props) {
    const nv = firstTile(props)
    const { id, nFrame4D = 1 } = volumeAt(nv, p.index)
    const frame = Number(p.frame)
    if (!id || frame > nFrame4D) {
      throw new Error(`Volume ${p.index} has ${nFrame4D} frame(s), so there is no frame ${frame}`)
    }
    await nv.setFrame4D(id, frame - 1)
    return { frame }
  },

  async snapshot(_p, props) {
    const tiles = props.nvArray.value.filter((nv) => nv.canvas?.isConnected)
    const png = await captureScreenshot(tiles, tiles[0]?.backgroundColor)
    if (!png) {
      throw new Error('No image is open')
    }
    return { png: toBase64(png), panels: tiles.length }
  },
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

/** Tell MATLAB once both the host and the app are there. */
function emitReady() {
  if (hostRef && appPropsGlobal) {
    emit('ready', {})
  }
}

async function dispatch(msg: CallMessage) {
  const { id, method, params } = msg
  const fn = methods[method]
  if (!fn) {
    reply(id, false, null, `Unknown method "${method}"`)
    return
  }
  try {
    const value = await fn(params ?? {}, appPropsGlobal!)
    reply(id, true, value)
  } catch (err) {
    reply(id, false, null, err instanceof Error ? err.message : String(err))
  }
}

const reportStartup = window.setup
window.setup = (htmlComponent: MatlabHTMLComponent) => {
  reportStartup?.(htmlComponent)
  hostRef = htmlComponent
  htmlComponent.addEventListener('nvcall', (event: MatlabEvent) => {
    void dispatch(event.Data as CallMessage)
  })
  emitReady()
}

function MatlabApp() {
  const [isReady, setIsReady] = useState(false)
  // uihtml ignores downloads, and the reset entry (`home`) reloads the page,
  // which cuts it off from MATLAB.
  const appProps = useAppState({
    ...defaultSettings,
    menuItems: { ...defaultSettings.menuItems!, home: false, saveScene: false, screenshot: false },
  })

  // One-time wiring. listenToMessages adds a window 'message' listener with no
  // de-dup, so re-running would process each message N times. The signals in
  // appProps are stable for the component's lifetime, so an empty dep array is
  // correct even though appProps's identity changes per render.
  useEffect(() => {
    appPropsGlobal = appProps
    listenToMessages(appProps)
    setIsReady(true)
    emitReady()
  }, [])

  // Forward crosshair movement. Volume.tsx updates `location` whenever NiiVue's
  // locationChange fires, which covers clicks, drags and programmatic moves.
  const locationValue = appProps.location.value
  useEffect(() => {
    if (!locationValue) {
      return
    }
    const nv = usableTile(appProps)
    if (!nv) {
      return
    }
    emit('crosshairMoved', locationPayload(nv))
  }, [locationValue])

  if (!isReady) {
    return <div>Initializing NiiVue...</div>
  }

  return <App appProps={appProps} />
}

const app = document.getElementById('app')
if (app) {
  render(<MatlabApp />, app)
}
