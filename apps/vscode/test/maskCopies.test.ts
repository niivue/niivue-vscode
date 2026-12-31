import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExtensionContext, WebviewPanel } from 'vscode'
import { NiiVueEditorProvider } from '../src/editorProvider'
import { MaskCopies } from '../src/maskCopies'
import { __resetMock, FileType, Uri, window, workspace } from './vscode-mock'

/** Storage that all windows share, by path. */
let files: Map<string, { data: Uint8Array; mtime: number }>
let state: Map<string, unknown>
/** Answers a question that is on the screen. */
let questions: { text: string; answer: (choice?: string) => void }[]

const source = Uri.file('/data/T1w.nii.gz') as any
const mask = { filename: 'T1w_mask.nii.gz', mimeType: 'application/gzip', data: 'AQI=' }
const second = { ...mask, filename: 'T1w_mask2.nii.gz' }
const scene = (masks = [mask], id = 0) => ({ scene: id, image: 'T1w.nii.gz', masks })
const panel = () => ({}) as WebviewPanel

function newWindow(): MaskCopies {
  const context = {
    globalStorageUri: Uri.file('/storage'),
    globalState: {
      get: (key: string) => state.get(key),
      update: async (key: string, value: unknown) => void state.set(key, value),
    },
  }
  return new MaskCopies(context as unknown as ExtensionContext)
}

const copies = () => [...files.keys()].filter((path) => path.endsWith('.json'))
const settle = () => vi.advanceTimersByTimeAsync(1)
const asked = () => questions.map(({ text }) => text)
const answer = async (choice?: string) => {
  questions.shift()!.answer(choice)
  await settle()
}
const written = () =>
  [...files.keys()].filter((path) => path.startsWith('/data/')).map((path) => path.slice(6))

beforeEach(() => {
  __resetMock()
  vi.useFakeTimers()
  files = new Map()
  state = new Map()
  questions = []
  const { fs } = workspace
  const missing = () => new Error('not found')
  fs.writeFile.mockImplementation(async ({ path }, data) => {
    files.set(path, { data, mtime: Date.now() })
  })
  fs.readFile.mockImplementation(async ({ path }) => {
    if (!files.has(path)) throw missing()
    return files.get(path)!.data
  })
  fs.stat.mockImplementation(async ({ path }) => {
    if (!files.has(path)) throw missing()
    const { data, mtime } = files.get(path)!
    return { size: data.length, mtime }
  })
  fs.rename.mockImplementation(async (from, to, options) => {
    if (!files.has(from.path) || (files.has(to.path) && !options?.overwrite)) throw missing()
    files.set(to.path, files.get(from.path)!)
    files.delete(from.path)
  })
  fs.delete.mockImplementation(async ({ path }) => {
    const found = [...files.keys()].filter((f) => f === path || f.startsWith(`${path}/`))
    if (found.length === 0) throw missing()
    found.forEach((f) => files.delete(f))
  })
  fs.readDirectory.mockImplementation(async ({ path }: Uri) => {
    const inside = [...files.keys()].filter((f) => f.startsWith(`${path}/`))
    if (inside.length === 0) throw missing()
    const names = new Set(inside.map((f) => f.slice(path.length + 1).split('/')[0]))
    return [...names].map((name) => [name, FileType.Unknown])
  })
  fs.isWritableFileSystem.mockReturnValue(true)
  window.showSaveDialog.mockImplementation(async (options: any) => options.defaultUri)
  window.showWarningMessage.mockImplementation(
    (text: string) => new Promise((resolve) => questions.push({ text, answer: resolve })),
  )
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('unsaved masks when a viewer closes', () => {
  it('are asked for, and saved next to the image', async () => {
    const copiesOfWindow = newWindow()
    const viewer = panel()
    await copiesOfWindow.keep(viewer, source, scene())
    expect(asked()).toEqual([])
    copiesOfWindow.viewerGone(viewer)
    await settle()
    expect(asked()).toEqual(['The mask of T1w.nii.gz is not saved.'])
    await answer('Save')
    expect(written()).toEqual(['T1w_mask.nii.gz'])
    expect([...files.get('/data/T1w_mask.nii.gz')!.data]).toEqual([1, 2])
    expect(copies()).toEqual([])
  })

  it('are deleted by Discard', async () => {
    const copiesOfWindow = newWindow()
    const viewer = panel()
    await copiesOfWindow.keep(viewer, source, scene())
    copiesOfWindow.viewerGone(viewer)
    await settle()
    await answer('Discard')
    expect(copies()).toEqual([])
    expect(written()).toEqual([])
  })

  it('are not asked for once the viewer saved or erased them', async () => {
    const copiesOfWindow = newWindow()
    const viewer = panel()
    await copiesOfWindow.keep(viewer, source, scene())
    await copiesOfWindow.keep(viewer, source, scene([]))
    await copiesOfWindow.viewerGone(viewer)
    expect(copies()).toEqual([])
    expect(asked()).toEqual([])
  })

  it('are kept once per scene, in their last state', async () => {
    const copiesOfWindow = newWindow()
    const viewer = panel()
    await copiesOfWindow.keep(viewer, source, scene())
    await copiesOfWindow.keep(viewer, source, scene([{ ...mask, data: 'Aw==' }]))
    await copiesOfWindow.keep(viewer, source, { ...scene([second], 1), image: 'FLAIR.nii' })
    expect(copies()).toHaveLength(2)
    copiesOfWindow.viewerGone(viewer)
    await settle()
    expect(asked()).toEqual([
      'The mask of T1w.nii.gz is not saved.',
      'The mask of FLAIR.nii is not saved.',
    ])
    await answer('Save')
    expect([...files.get('/data/T1w_mask.nii.gz')!.data]).toEqual([3])
  })

  it('are asked for again when the save dialog is cancelled, without those saved', async () => {
    const copiesOfWindow = newWindow()
    const viewer = panel()
    await copiesOfWindow.keep(viewer, source, scene([mask, second]))
    copiesOfWindow.viewerGone(viewer)
    await settle()
    window.showSaveDialog.mockResolvedValueOnce(Uri.file('/data/first.nii.gz'))
    window.showSaveDialog.mockResolvedValueOnce(undefined)
    await answer('Save')
    expect(written()).toEqual(['first.nii.gz'])
    expect(asked()).toHaveLength(1)
    expect(copies()).toHaveLength(1)
    await answer('Save')
    expect(written()).toEqual(['first.nii.gz', 'T1w_mask2.nii.gz'])
    expect(copies()).toEqual([])
  })

  it('are asked for with a note when the last changes had not come', async () => {
    const copiesOfWindow = newWindow()
    const viewer = panel()
    copiesOfWindow.copyPending(viewer, scene())
    copiesOfWindow.keep(viewer, source, scene())
    copiesOfWindow.copyDone(viewer, scene())
    copiesOfWindow.copyPending(viewer, scene())
    copiesOfWindow.copyPending(viewer, { scene: 1, image: 'FLAIR.nii' })
    copiesOfWindow.viewerGone(viewer)
    await settle()
    expect(asked().sort()).toEqual([
      'If you just changed the mask of FLAIR.nii, the last changes are lost.',
      'The mask of T1w.nii.gz is not saved. The last changes may be missing.',
    ])
  })

  it('stay after a dismissed question and are asked for at the next start', async () => {
    const first = newWindow()
    const viewer = panel()
    await first.keep(viewer, source, scene())
    first.viewerGone(viewer)
    await settle()
    await answer(undefined)
    expect(copies()).toHaveLength(1)
    expect(asked()).toEqual([])
    vi.clearAllTimers()
    newWindow().start()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(asked()).toHaveLength(1)
  })
})

describe('unsaved masks when a window closes', () => {
  it('are asked for at the next start', async () => {
    const first = newWindow()
    await first.keep(panel(), source, scene())
    vi.clearAllTimers()
    newWindow().start()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(asked()).toEqual(['The mask of T1w.nii.gz is not saved.'])
    await answer('Save')
    expect(written()).toEqual(['T1w_mask.nii.gz'])
    expect(copies()).toEqual([])
  })

  it('are left alone while another window has them open', async () => {
    await newWindow().keep(panel(), source, scene())
    newWindow().start()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(asked()).toEqual([])
    expect(copies()).toHaveLength(1)
  })

  it('are left alone after the computer slept', async () => {
    await newWindow().keep(panel(), source, scene())
    const beats = vi.spyOn(workspace.fs, 'writeFile')
    beats.mockImplementation(async () => {}) // late ones of the first window
    newWindow().start()
    await settle()
    vi.setSystemTime(Date.now() + 3_600_000)
    await vi.advanceTimersByTimeAsync(9_000)
    expect(asked()).toEqual([])
  })

  it('are asked for by one window only', async () => {
    const first = newWindow()
    await first.keep(panel(), source, scene())
    vi.clearAllTimers()
    newWindow().start()
    newWindow().start()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(asked()).toHaveLength(1)
  })
})

it('touches no storage before there is a mask', async () => {
  const copiesOfWindow = newWindow()
  await copiesOfWindow.start()
  await copiesOfWindow.keep(panel(), source, scene([]))
  await copiesOfWindow.viewerGone(panel())
  const { writeFile, readDirectory, stat } = workspace.fs
  ;[writeFile, readDirectory, stat].forEach((call) => expect(call).not.toHaveBeenCalled())
})

it('says once when a copy cannot be written', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  workspace.fs.writeFile.mockRejectedValue(new Error('disk full'))
  const copiesOfWindow = newWindow()
  const viewer = panel()
  await copiesOfWindow.keep(viewer, source, scene())
  await copiesOfWindow.keep(viewer, source, scene())
  expect(asked()).toEqual([expect.stringContaining('could not keep a copy')])
  copiesOfWindow.copyPending(viewer, scene())
  copiesOfWindow.copyDone(viewer, scene())
  await copiesOfWindow.viewerGone(viewer)
  expect(asked()[1]).toContain('the last changes are lost')

  const saved = panel()
  await copiesOfWindow.keep(saved, source, scene())
  copiesOfWindow.copyPending(saved, scene())
  copiesOfWindow.keep(saved, source, scene([])) // saved by the user
  copiesOfWindow.copyDone(saved, scene())
  await copiesOfWindow.viewerGone(saved)
  expect(asked()).toHaveLength(2)
})

it('is wired to the messages and the end of every viewer tab', async () => {
  files.set('/data/sub-02/T1w.nii.gz', { data: new Uint8Array(4), mtime: 0 })
  const listeners: ((e: unknown) => Promise<void>)[] = []
  let dispose = () => {}
  const viewer = {
    webview: { onDidReceiveMessage: (cb: any) => listeners.push(cb) },
    onDidDispose: (cb: any) => (dispose = cb),
  }
  const keeper = { keep: vi.fn(), copyPending: vi.fn(), viewerGone: vi.fn() }
  NiiVueEditorProvider.maskCopies = keeper as unknown as MaskCopies
  ;(NiiVueEditorProvider as any).addCommonListeners(viewer, source)
  await listeners[0]({ type: 'unsavedMasks', body: scene() })
  expect(keeper.keep).toHaveBeenCalledWith(viewer, source, scene())

  // In a compare view, each image counts with its own folder.
  const image = Uri.file('/data/sub-02/T1w.nii.gz') as any
  const webview = Object.assign(viewer.webview, { options: {} }) as any
  const sent = await NiiVueEditorProvider.uriToImageBody(image, webview)
  const named = { ...scene(), source: sent.uri }
  const resolved = { ...named, image: 'sub-02/T1w.nii.gz' }
  await listeners[0]({ type: 'maskCopyPending', body: named })
  expect(keeper.copyPending).toHaveBeenCalledWith(viewer, resolved)
  await listeners[0]({ type: 'unsavedMasks', body: named })
  expect(keeper.keep).toHaveBeenLastCalledWith(viewer, image, resolved)
  const save = vi.spyOn(NiiVueEditorProvider, 'saveFile').mockResolvedValue(null)
  await listeners[0]({ type: 'saveFile', body: { ...mask, source: sent.uri } })
  expect(save).toHaveBeenCalledWith(expect.anything(), image)
  await listeners[0]({ type: 'saveFile', body: mask })
  expect(save).toHaveBeenLastCalledWith(expect.anything(), source)

  await listeners[0]({ type: 'ready' })
  dispose()
  expect(keeper.viewerGone).toHaveBeenCalledTimes(2)
  NiiVueEditorProvider.maskCopies = undefined
})
