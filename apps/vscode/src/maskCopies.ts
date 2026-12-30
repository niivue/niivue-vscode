import * as vscode from 'vscode'
import { NiiVueEditorProvider } from './editorProvider'

interface SceneName {
  scene: number
  image: string
}

/** What the viewer sends of a scene, with the masks as `saveFile` takes them. */
interface SceneMasks extends SceneName {
  masks: { filename: string; mimeType: string; data: string }[]
}

interface MaskCopy {
  image: string
  source: string
  masks: SceneMasks['masks']
}

interface OpenScene {
  image: string
  /** Where the copy is, if there is one. */
  file?: vscode.Uri
  /** The last edits are not in the copy yet. */
  isPending: boolean
  /** The last copy could not be written. */
  hasFailed: boolean
}

const HAS_COPIES = 'niivue.hasMaskCopies'
const SIGN_OF_LIFE = 'alive'
const SIGN_OF_LIFE_MS = 3_000
/** A sign that stays the same for this long is of a window that is gone. */
const WATCH_MS = 8_000

/**
 * Copies of the masks that are drawn but not saved, as VS Code cannot keep a
 * viewer open: once the viewer is gone, the user is asked for them.
 *
 * Each window has a folder in the storage of the extension, with a file for each
 * scene and a sign of life that keeps changing. Other windows leave the folder
 * alone while it does. After that, the first window that takes a file asks for it.
 */
export class MaskCopies {
  private readonly root: vscode.Uri
  private readonly folder: vscode.Uri
  private readonly open = new Map<vscode.WebviewPanel, Map<number, OpenScene>>()
  private count = 0
  private queue: Promise<unknown> = Promise.resolve()
  private heartbeat?: ReturnType<typeof setInterval>
  private hasWarned = false

  constructor(private readonly context: vscode.ExtensionContext) {
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
    this.root = vscode.Uri.joinPath(context.globalStorageUri, 'unsaved-masks')
    this.folder = vscode.Uri.joinPath(this.root, id)
  }

  /** Ask for the masks of windows that are gone. Does nothing where none was ever kept. */
  async start(): Promise<void> {
    if (this.context.globalState.get(HAS_COPIES)) {
      await this.search()
    }
  }

  /** Keep the masks in place of those kept of the same scene; none deletes the copy. */
  keep(panel: vscode.WebviewPanel, source: vscode.Uri, body: SceneMasks): Promise<void> {
    return this.inTurn(async () => {
      const scene = this.sceneOf(panel, body)
      const { image, masks } = body
      if (masks.length === 0) {
        if (scene.file) {
          await this.remove(scene.file)
        }
        scene.file = undefined
        scene.hasFailed = false
        return
      }
      const file = scene.file ?? vscode.Uri.joinPath(this.folder, `${this.count++}.json`)
      try {
        await this.write(file, { image, masks, source: source.toString() })
        scene.file = file
        scene.hasFailed = false
      } catch (error) {
        console.error(error)
        scene.hasFailed = true
        if (!this.hasWarned) {
          this.hasWarned = true
          vscode.window.showWarningMessage(
            'NiiVue could not keep a copy of the unsaved mask. Save it before you close the viewer.',
          )
        }
      }
    })
  }

  /** The mask is being edited, so its copy lacks something until `copyDone`. */
  copyPending(panel: vscode.WebviewPanel, body: SceneName): Promise<void> {
    return this.inTurn(async () => {
      this.sceneOf(panel, body).isPending = true
    })
  }

  copyDone(panel: vscode.WebviewPanel, body: SceneName): Promise<void> {
    return this.inTurn(async () => {
      const scene = this.sceneOf(panel, body)
      scene.isPending = scene.hasFailed
    })
  }

  /** Ask for what the viewer has not saved, after it closed or started anew. */
  async viewerGone(panel: vscode.WebviewPanel): Promise<void> {
    const scenes = await this.inTurn(async () => {
      const scenes = [...(this.open.get(panel)?.values() ?? [])]
      this.open.delete(panel)
      return scenes
    })
    await Promise.all(
      scenes.map(async ({ image, file, isPending }) => {
        if (file) {
          await this.ask(file, isPending)
        } else if (isPending) {
          vscode.window.showWarningMessage(
            NiiVueEditorProvider.plainText(
              `If you just changed the mask of ${image}, the last changes are lost.`,
            ),
          )
        }
      }),
    )
  }

  private sceneOf(panel: vscode.WebviewPanel, { scene: id, image }: SceneName): OpenScene {
    const scenes = this.open.get(panel) ?? new Map<number, OpenScene>()
    this.open.set(panel, scenes)
    const scene = scenes.get(id) ?? { image, isPending: false, hasFailed: false }
    scene.image = image
    scenes.set(id, scene)
    return scene
  }

  private inTurn<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action)
    this.queue = result.catch(() => undefined)
    return result
  }

  /** Dismissed, the copy stays for the next start. */
  private async ask(file: vscode.Uri, isOld = false): Promise<void> {
    const copy = await this.read(file)
    if (!copy) {
      return
    }
    const source = vscode.Uri.parse(copy.source)
    const image = copy.image || source.path.split('/').pop()
    while (copy.masks.length > 0) {
      const answer = await vscode.window.showWarningMessage(
        NiiVueEditorProvider.plainText(
          `The mask of ${image} is not saved.${isOld ? ' The last changes may be missing.' : ''}`,
        ),
        'Save',
        'Discard',
      )
      if (!answer) {
        return
      }
      const isSaved = async (mask: MaskCopy['masks'][number]) =>
        (await NiiVueEditorProvider.saveFile(mask, source)) !== null
      const left: MaskCopy['masks'] = []
      if (answer === 'Save') {
        for (const mask of copy.masks) {
          if (!(await isSaved(mask))) {
            left.push(mask)
          }
        }
      }
      if (left.length > 0 && left.length < copy.masks.length) {
        const rest = { ...copy, masks: left }
        await this.inTurn(() => this.write(file, rest)).catch(console.error)
      }
      copy.masks = left
    }
    await this.remove(file)
  }

  /** Goes on while other windows have masks, as those may be gone the next time. */
  private async search(): Promise<void> {
    let before = await this.signsOfOthers()
    while (before.size > 0) {
      const start = Date.now()
      await new Promise((resolve) => setTimeout(resolve, WATCH_MS))
      // Much longer when the computer slept, and the others with it.
      if (Date.now() - start < 2 * WATCH_MS) {
        for (const [name, sign] of await this.signsOfOthers()) {
          if (before.get(name) === sign) {
            await this.takeOver(vscode.Uri.joinPath(this.root, name))
          }
        }
      }
      before = await this.signsOfOthers()
    }
  }

  /** By the name of the folder; empty for one without a sign. */
  private async signsOfOthers(): Promise<Map<string, string>> {
    const signs = new Map<string, string>()
    for (const name of await this.list(this.root)) {
      const folder = vscode.Uri.joinPath(this.root, name)
      if (folder.path !== this.folder.path) {
        const file = vscode.Uri.joinPath(folder, SIGN_OF_LIFE)
        const sign = await vscode.workspace.fs.readFile(file).then(
          (bytes) => new TextDecoder().decode(bytes),
          () => '',
        )
        signs.set(name, sign)
      }
    }
    return signs
  }

  private async takeOver(folder: vscode.Uri): Promise<void> {
    const names = (await this.list(folder)).filter((name) => name.endsWith('.json'))
    for (const name of names) {
      const file = vscode.Uri.joinPath(this.folder, `${this.count++}.json`)
      try {
        await this.showLife()
        await vscode.workspace.fs.rename(vscode.Uri.joinPath(folder, name), file)
      } catch {
        continue // Another window was first.
      }
      this.ask(file).catch(console.error)
    }
    if ((await this.list(folder)).every((name) => !name.endsWith('.json'))) {
      await this.remove(folder)
    }
  }

  private async write(file: vscode.Uri, copy: MaskCopy): Promise<void> {
    await this.showLife()
    // Renamed into place, so that a crash leaves the old copy or the new one.
    const draft = vscode.Uri.joinPath(this.folder, 'draft')
    await vscode.workspace.fs.writeFile(draft, new TextEncoder().encode(JSON.stringify(copy)))
    await vscode.workspace.fs.rename(draft, file, { overwrite: true })
  }

  private async read(file: vscode.Uri): Promise<MaskCopy | null> {
    try {
      return JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(file)))
    } catch (error) {
      console.error(error)
      return null
    }
  }

  /** Before the first copy, so that no other window takes it. */
  private async showLife(): Promise<void> {
    if (this.heartbeat) {
      return
    }
    const sign = vscode.Uri.joinPath(this.folder, SIGN_OF_LIFE)
    const show = () =>
      vscode.workspace.fs.writeFile(sign, new TextEncoder().encode(String(Date.now())))
    await show()
    this.heartbeat = setInterval(() => show().then(undefined, console.error), SIGN_OF_LIFE_MS)
    await this.context.globalState.update(HAS_COPIES, true)
  }

  private async list(folder: vscode.Uri): Promise<string[]> {
    try {
      return (await vscode.workspace.fs.readDirectory(folder)).map(([name]) => name)
    } catch {
      return []
    }
  }

  private async remove(uri: vscode.Uri): Promise<void> {
    try {
      await vscode.workspace.fs.delete(uri, { recursive: true, useTrash: false })
    } catch {
      // Not there any more.
    }
  }
}
