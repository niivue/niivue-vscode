import {
  createSceneCommands,
  documentFile,
  fetchIfRenamed,
  findScene,
  isNvdFile,
  sceneIdOf,
  type ExtendedNiivue,
  type SceneFile,
  type ViewerGui,
} from '@niivue/react'
import { mountFreeBrowse } from 'freebrowse'
import 'freebrowse/style.css'
import { releaseCanvas } from './handover'

/** FreeBrowse keeps its choice of tool between mounts, but not on the instance. */
let isPenSelected = false

/** FreeBrowse behind the common GUI contract. It shows one scene and keeps the others. */
export const freeBrowseGui: ViewerGui<ExtendedNiivue> = {
  async mount(container, { scenes, createViewer, services }) {
    const viewers = scenes.viewers.length > 0 ? scenes.viewers : [createViewer()]
    const nv = viewers[scenes.active] ?? viewers[0]!
    const attached = new Promise((resolve) =>
      nv.addEventListener('viewAttached', resolve, { once: true }),
    )
    const freeBrowse = mountFreeBrowse(container, {
      nv,
      backend: null,
      persist: false,
      readUrlParams: false,
      // Shows the canvas at once instead of FreeBrowse's drop zone.
      dragDrop: false,
      // It can only save through a browser download, not through the host.
      downloadDisabled: services.saveFile !== undefined,
    })
    await attached
    if (nv.drawingVolume) {
      // It reads a drawing from this event only, and would offer to create an empty one.
      nv.dispatchEvent(new CustomEvent('drawingChanged', { detail: { action: 'load' } }))
      nv.drawIsEnabled = isPenSelected
    }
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
      async unmount() {
        freeBrowse.destroy()
        if (nv.drawingVolume) {
          isPenSelected = nv.drawIsEnabled
          nv.drawIsEnabled = false
        }
        await releaseCanvas(nv)
        return { viewers, active: viewers.indexOf(nv) }
      },
    }
  },
}

const contentOf = (nv: ExtendedNiivue): unknown[] => [...nv.volumes, ...nv.meshes, ...nv.signals]

/** Add a file to the scene of `nv`, or put it in place of what the scene holds. */
async function openFile(nv: ExtendedNiivue, file: SceneFile, isReplacing: boolean) {
  if (isNvdFile(file.name)) {
    await nv.loadDocument(await documentFile(file))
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
