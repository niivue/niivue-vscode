import type { AgentRequest, TabState } from '@niivue/nv-mcp'
import { coreHandlers, sceneState, serve, type Handlers } from '@niivue/nv-mcp/browser'
import { SLICE_TYPE, type NiiVueLocation } from '@niivue/niivue'
import type { AppProps } from './components/AppProps'
import type { ExtendedNiivue } from './events'
import { getSpatialUnit } from './utility'

/** What the host sends: a greeting to answer, or one nv-mcp message as JSON text. */
export type AgentMessage = { connection: string } & (
  { hello: { id: string; title: string; url: string } } | { text: string }
)

const LOAD_POLL_MS = 100
/** Below the server's own limit of 60 s, so that the agent reads why. */
const LOAD_TIMEOUT_MS = 55_000
const NO_SCENE: TabState = { volume: null, crosshair: null, plane: null }

/**
 * Answer an agent's request. The host runs the MCP server and relays its
 * messages, so the viewer opens no connection of its own. Every answer names
 * the `connection` its request came from.
 */
export async function handleAgentMessage(
  message: AgentMessage,
  appProps: AppProps,
  post: (answer: { connection: string; text: string }) => void,
): Promise<void> {
  const reply = (text: string) => post({ connection: message.connection, text })
  if ('hello' in message) {
    reply(JSON.stringify({ hello: { ...message.hello, state: currentState(appProps) } }))
    return
  }
  const request = JSON.parse(message.text) as Partial<AgentRequest>
  // The server also acknowledges the greeting, which needs no answer.
  if (request.method === undefined) return
  const response = await serve(
    { [request.method]: (params) => answer(appProps, request.method!, params) },
    request as AgentRequest,
  )
  reply(JSON.stringify({ ...response, state: currentState(appProps) }))
}

function currentState(appProps: AppProps): TabState {
  const [nv, ...others] = appProps.nvArray.value
  const isClear = nv?.isLoaded && nv.volumes.length > 0 && others.length === 0
  return isClear ? sceneState({ view: nv }) : NO_SCENE
}

/** The tile a call names, or the only one. With several it must name one: a guess could read another scan. */
function tileFor(appProps: AppProps, tile: unknown): ExtendedNiivue {
  const { value: all } = appProps.nvArray
  const nv = tile === undefined && all.length === 1 ? all[0] : all[tile as number]
  if (nv) return nv
  if (all.length === 0) throw new Error('The viewer shows no image.')
  const problem =
    tile === undefined ? 'The viewer shows several images' : `There is no tile ${tile}`
  throw new Error(`${problem}: name one with tile. Shown: ${JSON.stringify(tiles(appProps))}`)
}

/** `params.tile` says which image a request is about. */
export function answer(appProps: AppProps, method: string, params: Record<string, any> = {}) {
  if (method === 'wait_until_loaded') return waitUntilLoaded(appProps, params.name)
  const { tile, ...rest } = params
  const handler = tileHandlers(appProps, tileFor(appProps, tile))[method]
  if (!handler) throw new Error(`This viewer has no ${method}.`)
  return handler(rest)
}

function tileHandlers(appProps: AppProps, nv: ExtendedNiivue): Handlers {
  const core = coreHandlers({ view: nv, extraState: () => ({ tiles: tiles(appProps) }) })
  const own: Handlers = {
    read_voxel: (params) => readVoxel(nv, params),
    // The app applies its own view state on every render, so the change goes there too.
    set_view: async (params) => {
      const { sliceType, settings } = appProps
      // As the app does: a tile of surfaces only shows just the render.
      const isRenderOnly = params.slice === 'multiplanar' && nv.volumes.length === 0
      const result = await core.set_view(isRenderOnly ? { ...params, slice: 'render' } : params)
      if (params.slice !== undefined) {
        sliceType.value = isRenderOnly ? SLICE_TYPE.MULTIPLANAR : nv.sliceType
      }
      if (params.radiological !== undefined) {
        settings.value = { ...settings.value, radiologicalConvention: nv.isRadiological }
      }
      if (params.colorbar !== undefined) {
        settings.value = { ...settings.value, colorbar: nv.isColorbarVisible }
      }
      await nextLayout()
      return result
    },
  }
  return { ...core, ...own }
}

/**
 * The app lays its tiles out again for another view; a screenshot before that
 * is cut off. Hidden pages get no animation frames, hence the time limit.
 */
function nextLayout(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 200)
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
}

function tiles({ nvArray }: AppProps) {
  return nvArray.value.map((nv, tile) => ({
    tile,
    volumes: nv.volumes.map((volume) => volume.name),
    meshes: nv.meshes.map((mesh) => mesh.name),
    ...(nv.loadError ? { error: nv.loadError } : {}),
  }))
}

/**
 * Resolves once every tile shows its image or its load error; fails when none
 * has an image. Names the tile of the file `name`, or says that none has it.
 */
async function waitUntilLoaded(appProps: AppProps, name: unknown) {
  const { nvArray } = appProps
  const deadline = Date.now() + LOAD_TIMEOUT_MS
  const isSettled = () =>
    nvArray.value.length > 0 && nvArray.value.every((nv) => nv.isLoaded || nv.loadError)
  // The further series of a DICOM folder get their tiles after the first one is loaded.
  for (let settled = 0; settled < 2; settled = isSettled() ? settled + 1 : 0) {
    if (Date.now() > deadline) throw new Error('The file is still loading, or was closed.')
    await new Promise((resolve) => setTimeout(resolve, LOAD_POLL_MS))
  }
  if (nvArray.value.every((nv) => nv.loadError)) throw new Error(nvArray.value[0].loadError)
  const tile = nvArray.value.findIndex((nv) =>
    [...nv.volumes, ...nv.meshes].some((image) => image.name === name),
  )
  const answer = { tiles: tiles(appProps) }
  if (tile >= 0) return { tile, ...answer }
  return { note: `No tile is called ${name}. Check in tiles which image you want.`, ...answer }
}

/**
 * The values at a voxel or a point, or at the crosshair when neither is given.
 * The crosshair moves there, so the person sees the place and the same numbers
 * in the status bar.
 */
function readVoxel(nv: ExtendedNiivue, params: Record<string, unknown>) {
  const dims = nv.volumes[0]?.dimsRAS
  if (!dims) throw new Error('No volume is loaded, so there is no voxel to read.')
  const vox = point(params.vox, 'vox')
  const mm = point(params.mm, 'mm')
  if (vox && mm) throw new Error('Give vox or mm, not both.')
  // NiiVue keeps positions in the unit of the file.
  const perMm = { m: 0.001, mm: 1, µm: 1000 }[getSpatialUnit(nv.volumes[0])] ?? 1
  const position = mm?.map((v) => v * perMm) as typeof mm
  const target = position ? nv.mm2vox(position) : vox
  if (target && isOutside(target, dims)) {
    throw new Error(`Outside the volume, which has ${dims.slice(1, 4).join(' x ')} voxels.`)
  }
  let location: NiiVueLocation | undefined
  const onLocation = (e: CustomEvent<NiiVueLocation>) => (location = e.detail)
  nv.addEventListener('locationChange', onLocation)
  try {
    const place = position ?? (vox && nv.vox2mm(vox))
    if (place) nv.setCrosshairPos(place)
    else nv.createOnLocationChange()
  } finally {
    nv.removeEventListener('locationChange', onLocation)
  }
  if (!location) throw new Error('NiiVue did not report a location.')
  return {
    vox: Array.from(location.vox),
    mm: Array.from(location.mm, (v) => v / perMm),
    values: location.values.map(({ id, name, value, label, vox }) => {
      const grid = nv.volumes.find((volume) => volume.id === id)?.dimsRAS
      // NiiVue reads 0 where an overlay has no voxel.
      if (grid && isOutside(vox, grid)) return { name, value: null, outside: true }
      return { name, value, ...(label === undefined ? {} : { label }), vox: Array.from(vox) }
    }),
  }
}

function isOutside(vox: ArrayLike<number>, dims: number[]): boolean {
  return [0, 1, 2].some((i) => Math.round(vox[i]) < 0 || Math.round(vox[i]) >= dims[i + 1])
}

function point(value: unknown, name: string): [number, number, number] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
    throw new Error(`${name} takes three numbers.`)
  }
  return value as [number, number, number]
}
