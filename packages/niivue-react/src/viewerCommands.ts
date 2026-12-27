import type { SceneFile, SceneId, ViewerCommands } from '@niivue/viewer-protocol'
import type { AppProps } from './components/AppProps'
import { addImage, type ExtendedNiivue, handleMessage } from './events'
import { createSceneCommands, findScene, sceneIdOf } from './sceneCommands'
import { fileNameOfUrl } from './webviewResource'

/**
 * The format is read off the name, so a URL that does not end in it, such as a
 * download link, is fetched here.
 */
export async function fetchIfRenamed(file: SceneFile): Promise<SceneFile> {
  if (!('url' in file) || fileNameOfUrl(file.url) === file.name) {
    return file
  }
  const response = await fetch(file.url)
  if (!response.ok) {
    throw new Error(`Could not fetch ${file.name} (${response.status})`)
  }
  return { name: file.name, data: await response.arrayBuffer() }
}

/** The commands of `@niivue/viewer-protocol` for the viewer's own GUI. */
export function createViewerCommands(appProps: AppProps): ViewerCommands {
  const { nvArray, selection } = appProps
  const viewers = () => nvArray.value.filter((nv) => nv.isLoaded || nv.loadError)

  const open = async (body: { uri: string; data: ArrayBuffer | string }): Promise<SceneId> => {
    const nv: ExtendedNiivue = addImage(body, appProps)
    await nv.loaded
    if (!nv.isLoaded) {
      throw new Error(nv.loadError || `${body.uri} was closed while loading`)
    }
    return sceneIdOf(nv)
  }

  return {
    ...createSceneCommands({
      viewers,
      active: () => {
        const selected = nvArray.value[selection.value[0] ?? -1]
        return viewers().find((nv) => nv === selected) ?? viewers()[0]
      },
      watch: (cb) => nvArray.subscribe(cb),
    }),
    async openFiles(files, { add = false, scene } = {}) {
      const target = add ? findScene(viewers(), { scene }) : undefined
      const bodies = (await Promise.all(files.map(fetchIfRenamed))).map((file) =>
        'url' in file ? { uri: file.url, data: '' } : { uri: file.name, data: file.data },
      )
      if (!target) {
        return Promise.all(bodies.map(open))
      }
      for (const body of bodies) {
        const index = nvArray.value.indexOf(target)
        if (index < 0) {
          throw new Error(`Scene ${sceneIdOf(target)} was closed before ${body.uri} was added`)
        }
        await handleMessage({ type: 'overlay', body: { ...body, index } }, appProps)
      }
      return [sceneIdOf(target)]
    },
  }
}
