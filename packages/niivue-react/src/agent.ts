import type {
  SceneCommands,
  SceneDescription,
  SceneOption,
  ScenePoint,
} from '@niivue/viewer-protocol'
import type { AppProps } from './components/AppProps'
import type { ExtendedNiivue } from './events'
import { createActiveSceneCommands, shownElsewhere } from './gui/activeSceneCommands'
import { firstItemOf, sceneIdOf } from './sceneCommands'
import { createViewerCommands } from './viewerCommands'

/** The open scenes, and how many more tiles have no image yet. */
export interface AgentScenes {
  /**
   * `uri` is what the host sent for the scene, for a DICOM series that of a file
   * of its folder. Empty once another image is the first one of the scene.
   * `isWholeFolder` marks the scene that all files of the folder went to.
   */
  scenes: (SceneDescription & { uri: string; isSeries: boolean; isWholeFolder: boolean })[]
  loading: number
}

/** What the host can ask for. */
export interface AgentMethods extends Omit<SceneCommands, 'describeScenes'> {
  listScenes(): Promise<AgentScenes>
  /** The same, once all scenes are loaded or failed to. */
  whenLoaded(): Promise<AgentScenes>
}

/** What the host relays from an agent. */
export interface AgentRequest {
  /** Repeated in the answer, as is `id`. */
  connection: string
  id: number
  method: keyof AgentMethods
  args: unknown[]
}

export type AgentAnswer = { connection: string; id: number } & (
  { result: unknown } | { error: string }
)

/**
 * Answer an agent's request. The host runs the MCP server and relays its
 * calls, so the viewer opens no connection of its own.
 */
export async function handleAgentRequest(
  { connection, id, method, args }: AgentRequest,
  appProps: AppProps,
  post: (answer: AgentAnswer) => void,
): Promise<void> {
  try {
    const { nv: elsewhere } = shownElsewhere
    const { describeScenes, getView, setView, readVoxel, screenshot } = elsewhere
      ? createActiveSceneCommands(elsewhere)
      : createViewerCommands(appProps)
    const listScenes = async (): Promise<AgentScenes> => {
      const tiles = elsewhere ? [elsewhere] : appProps.nvArray.value
      const scenes = await describeScenes()
      return {
        scenes: scenes.map((description) => {
          // The address counts only while the image it was sent for is the first one.
          const nv = tiles.find(
            (nv) => sceneIdOf(nv) === description.scene && firstItemOf(nv) === nv.uriItem,
          )
          const [uri = ''] = [nv?.seriesOf || (nv?.uri ?? '')].flat()
          const isWholeFolder = Array.isArray(nv?.uri)
          const isSeries = isWholeFolder || Boolean(nv?.seriesOf)
          return { ...description, uri, isSeries, isWholeFolder }
        }),
        loading: tiles.filter((nv) => !isSettled(nv)).length,
      }
    }
    const methods: Record<AgentRequest['method'], (...args: any[]) => Promise<unknown>> = {
      listScenes,
      getView,
      setView,
      readVoxel: async (options?: SceneOption & { at?: ScenePoint }) => {
        const location = await readVoxel(options)
        return { ...location, values: location.values.map(withNamedValue) }
      },
      screenshot,
      whenLoaded: async () => {
        if (!elsewhere) {
          await whenLoaded(appProps)
        }
        return listScenes()
      },
    }
    if (!Object.keys(methods).includes(method)) {
      throw new Error(`The viewer has no command ${method}`)
    }
    post({ connection, id, result: await methods[method](...args) })
  } catch (error) {
    post({ connection, id, error: error instanceof Error ? error.message : String(error) })
  }
}

/** JSON has no NaN and would make it null, which means that there is no voxel. */
function withNamedValue<T extends { value: number | null }>(entry: T) {
  const { value } = entry
  return value === null || Number.isFinite(value) ? entry : { ...entry, value: String(value) }
}

const isSettled = (nv: ExtendedNiivue) => nv.isLoaded || Boolean(nv.loadError)

const SERIES_DELAY_MS = 100

/** Resolves once there are scenes and all of them are loaded or failed to. */
async function whenLoaded({ nvArray }: AppProps): Promise<void> {
  const areSettled = () => nvArray.value.length > 0 && nvArray.value.every(isSettled)
  do {
    let stop = () => {}
    await new Promise<void>((resolve) => {
      stop = nvArray.subscribe(() => areSettled() && resolve())
    })
    stop()
    // The further series of a DICOM folder get their scenes just after the first is loaded.
    await new Promise((resolve) => setTimeout(resolve, SERIES_DELAY_MS))
  } while (!areSettled())
}
