import {
  createSceneCommands,
  documentFile,
  fetchIfRenamed,
  findScene,
  isNvdFile,
  sceneIdOf,
  type ExtendedNiivue,
  type SceneFile,
  type ViewerCommands,
} from '@niivue/react'

/** The commands for a GUI that shows the scene of `nv` only and follows its events. */
export function createActiveSceneCommands(nv: ExtendedNiivue): ViewerCommands {
  const shown = () => {
    if (contentOf(nv).length === 0) {
      return []
    }
    nv.loadError = '' // of a file that another GUI could not open in it
    return [nv]
  }
  return {
    ...createSceneCommands({
      viewers: shown,
      active: () => nv,
      watch(cb) {
        cb([nv])
        return () => {}
      },
    }),
    async openFiles(files, { add = false, scene } = {}) {
      if (add) {
        findScene(shown(), { scene })
      } else if (files.length === 0) {
        return []
      }
      for (const [i, file] of files.entries()) {
        await openFile(nv, file, !add && i === 0)
      }
      return [sceneIdOf(nv)]
    },
  }
}

const contentOf = (nv: ExtendedNiivue): unknown[] => [...nv.volumes, ...nv.meshes, ...nv.signals]

/** Add a file to the scene of `nv`, or put it in place of what the scene holds. */
async function openFile(nv: ExtendedNiivue, file: SceneFile, isReplacing: boolean) {
  if (isNvdFile(file.name)) {
    await nv.loadDocument(await documentFile(file))
    nv.drawIsEnabled = false // which a drawing in the document turns on
    return
  }
  const named = await fetchIfRenamed(file)
  const source = 'url' in named ? named.url : new File([named.data], named.name)
  const before = new Set(contentOf(nv))
  const isAdded = (item: unknown) => !before.has(item)
  await (isReplacing ? nv.loadImage(source) : nv.addImage(source))
  // NiiVue only logs a mesh it cannot read.
  if (!contentOf(nv).some(isAdded)) {
    throw new Error(`${file.name} could not be read`)
  }
  if (isReplacing) {
    nv.closeDrawing() // of the image before
  }
  // It replaces volumes by volumes and meshes by meshes only.
  if (isReplacing && !nv.volumes.some(isAdded)) {
    await nv.removeAllVolumes()
  }
  if (isReplacing && !nv.meshes.some(isAdded)) {
    await nv.removeAllMeshes()
  }
  if (isReplacing) {
    for (let i = nv.signals.length - 1; i >= 0; i--) {
      if (!isAdded(nv.signals[i])) {
        nv.removeSignal(i)
      }
    }
  }
}
