import type { SceneId, ViewerCommands } from '@niivue/viewer-protocol'
import type { AppProps } from './components/AppProps'
import { addImage, type ExtendedNiivue, handleMessage } from './events'
import { createSceneCommands, findScene, sceneIdOf } from './sceneCommands'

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
      active: () => nvArray.value[selection.value[0] ?? 0] ?? nvArray.value[0],
      watch: (cb) => nvArray.subscribe(cb),
    }),
    async openFiles(files, { add = false, scene } = {}) {
      const bodies = files.map((file) =>
        'url' in file ? { uri: file.url, data: '' } : { uri: file.name, data: file.data },
      )
      if (!add) {
        return Promise.all(bodies.map(open))
      }
      const nv = findScene(viewers(), { scene })
      for (const body of bodies) {
        const index = nvArray.value.indexOf(nv)
        await handleMessage({ type: 'overlay', body: { ...body, index } }, appProps)
      }
      return [sceneIdOf(nv)]
    },
  }
}
