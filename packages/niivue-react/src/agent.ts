import type { AgentRequest, TabState } from '@niivue/nv-mcp'
import { coreHandlers, sceneState, serve, type Handlers } from '@niivue/nv-mcp/browser'
import type { NiiVueLocation } from '@niivue/niivue'
import type { AppProps } from './components/AppProps'
import type { ExtendedNiivue } from './events'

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
  const response = await serve(agentHandlers(appProps), request as AgentRequest)
  reply(JSON.stringify({ ...response, state: currentState(appProps) }))
}

function currentState(appProps: AppProps): TabState {
  const nv = shownTile(appProps)
  return nv?.isLoaded && nv.volumes.length > 0 ? sceneState({ view: nv }) : NO_SCENE
}

/** The tile an agent works on: the first selected one, like the status bar. */
function shownTile({ nvArray, selection }: AppProps): ExtendedNiivue | undefined {
  return nvArray.value[selection.value[0] ?? 0] ?? nvArray.value[0]
}

export function agentHandlers(appProps: AppProps): Handlers {
  const nv = shownTile(appProps)
  const own: Handlers = { wait_until_loaded: () => waitUntilLoaded(appProps) }
  if (!nv) return own
  const core = coreHandlers({ view: nv, extraState: () => ({ tiles: tiles(appProps) }) })
  return {
    ...core,
    ...own,
    read_voxel: (params) => readVoxel(nv, params),
    // The app applies its own view state on every render, so the change goes there too.
    set_view: async (params) => {
      const result = await core.set_view(params)
      const { sliceType, settings } = appProps
      if (params.slice !== undefined) sliceType.value = nv.sliceType
      if (params.radiological !== undefined || params.colorbar !== undefined) {
        settings.value = {
          ...settings.value,
          radiologicalConvention: nv.isRadiological,
          colorbar: nv.isColorbarVisible,
        }
      }
      await nextLayout()
      return result
    },
  }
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
  return nvArray.value.map((nv) => ({
    volumes: nv.volumes.map((volume) => volume.name),
    meshes: nv.meshes.map((mesh) => mesh.name),
    ...(nv.loadError ? { error: nv.loadError } : {}),
  }))
}

/** Resolves once every tile shows its image or its load error; fails when none has an image. */
async function waitUntilLoaded(appProps: AppProps) {
  const { nvArray } = appProps
  const deadline = Date.now() + LOAD_TIMEOUT_MS
  while (nvArray.value.length === 0 || nvArray.value.some((nv) => !nv.isLoaded && !nv.loadError)) {
    if (Date.now() > deadline) throw new Error('The file is still loading, or was closed.')
    await new Promise((resolve) => setTimeout(resolve, LOAD_POLL_MS))
  }
  if (nvArray.value.every((nv) => nv.loadError)) throw new Error(nvArray.value[0].loadError)
  return { tiles: tiles(appProps) }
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
  const target = mm ? nv.mm2vox(mm) : vox
  if (target && isOutside(target, dims)) {
    throw new Error(`Outside the volume, which has ${dims.slice(1, 4).join(' x ')} voxels.`)
  }
  let location: NiiVueLocation | undefined
  const onLocation = (e: CustomEvent<NiiVueLocation>) => (location = e.detail)
  nv.addEventListener('locationChange', onLocation)
  try {
    const place = mm ?? (vox && nv.vox2mm(vox))
    if (place) nv.setCrosshairPos(place)
    else nv.createOnLocationChange()
  } finally {
    nv.removeEventListener('locationChange', onLocation)
  }
  if (!location) throw new Error('NiiVue did not report a location.')
  return {
    vox: Array.from(location.vox),
    mm: Array.from(location.mm),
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
