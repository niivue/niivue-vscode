import * as vscode from 'vscode'
import { NiiVueEditorProvider } from './editorProvider'

/** What the viewer sends of a scene, with the masks as `saveFile` takes them. */
interface SceneMasks {
  scene: number
  image: string
  masks: { filename: string; mimeType: string; data: string }[]
}

interface MaskCopy {
  image: string
  source: string
  masks: SceneMasks['masks']
}

const HAS_COPIES = 'niivue.hasMaskCopies'
const SIGN_OF_LIFE = 'alive'
const SIGN_OF_LIFE_MS = 4_000
const LOST_AFTER_MS = 12_000

/**
 * Copies of the masks that are drawn but not saved, as VS Code cannot keep a
 * viewer open: once the viewer is gone, the user is asked for them.
 *
 * Each window has a folder in the storage of the extension, with a file for each
 * scene and a sign of life. Other windows leave the folder alone while the sign
 * is fresh. Without one, the first window that takes a file asks for it.
 */
export class MaskCopies {
  private readonly root: vscode.Uri
  private readonly folder: vscode.Uri
  /** The files of the scenes that are open, by their viewer. */
  private readonly open = new Map<vscode.WebviewPanel, Map<number, vscode.Uri>>()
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
      const files = this.open.get(panel) ?? new Map<number, vscode.Uri>()
      this.open.set(panel, files)
      const file = files.get(body.scene)
      if (body.masks.length === 0) {
        if (file) {
          await this.remove(file)
          files.delete(body.scene)
        }
        return
      }
      const { image, masks } = body
      const target = file ?? vscode.Uri.joinPath(this.folder, `${this.count++}.json`)
      try {
        await this.write(target, { image, masks, source: source.toString() })
        files.set(body.scene, target)
      } catch (error) {
        console.error(error)
        if (!this.hasWarned) {
          this.hasWarned = true
          vscode.window.showWarningMessage(
            'NiiVue could not keep a copy of the unsaved mask. Save it before you close the viewer.',
          )
        }
      }
    })
  }

  /** Ask for what the viewer has not saved, after it closed or started anew. */
  async viewerGone(panel: vscode.WebviewPanel): Promise<void> {
    const files = await this.inTurn(async () => {
      const files = [...(this.open.get(panel)?.values() ?? [])]
      this.open.delete(panel)
      return files
    })
    await Promise.all(files.map((file) => this.ask(file)))
  }

  private inTurn<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action)
    this.queue = result.catch(() => undefined)
    return result
  }

  /** Dismissed, the copy stays for the next start. */
  private async ask(file: vscode.Uri): Promise<void> {
    const copy = await this.read(file)
    if (!copy) {
      return
    }
    const source = vscode.Uri.parse(copy.source)
    const image = copy.image || source.path.split('/').pop()
    while (copy.masks.length > 0) {
      const answer = await vscode.window.showWarningMessage(
        NiiVueEditorProvider.plainText(`The mask of ${image} is not saved.`),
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

  private async search(): Promise<void> {
    let isAnyAlive = false
    for (const name of await this.list(this.root)) {
      const folder = vscode.Uri.joinPath(this.root, name)
      if (folder.path === this.folder.path) {
        continue
      }
      if (await this.isAlive(folder)) {
        isAnyAlive = true
      } else {
        await this.takeOver(folder)
      }
    }
    // The sign of a window that just closed is still fresh.
    if (isAnyAlive) {
      setTimeout(() => this.search().catch(console.error), LOST_AFTER_MS)
    }
  }

  private async isAlive(folder: vscode.Uri): Promise<boolean> {
    try {
      const sign = await vscode.workspace.fs.stat(vscode.Uri.joinPath(folder, SIGN_OF_LIFE))
      return Date.now() - sign.mtime < LOST_AFTER_MS
    } catch {
      return false
    }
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
    const show = () => vscode.workspace.fs.writeFile(sign, new Uint8Array())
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
