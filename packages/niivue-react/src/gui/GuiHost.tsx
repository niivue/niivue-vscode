import { DRAG_MODE } from '@niivue/niivue'
import type { GuiHandle, Scenes, ViewerGui } from '@niivue/viewer-gui'
import type { Disposable, SceneLocation, ViewerCommands } from '@niivue/viewer-protocol'
import { useSignal } from '@preact/signals'
import type { ComponentType } from 'preact'
import { useEffect, useMemo, useRef } from 'preact/hooks'
import type { AppProps } from '../components/AppProps'
import { currentFileSaver, pageFileSaver, saveInHost } from '../document'
import { ExtendedNiivue } from '../events'
import { createViewerCommands } from '../viewerCommands'
import { createActiveSceneCommands, shownElsewhere } from './activeSceneCommands'
import { showBriefly } from './briefly'
import './GuiHost.css'
import { releaseCanvas } from './handover'
import { hasMask, maskChecksums, maskFiles, sourceOf } from './mask'
import { createMaskKeeper } from './maskKeeper'
import { OtherGuis } from './OtherGuis'
import { createOwnGui } from './ownGui'
import { otherGuis, type GuiEntry } from './registry'

const OWN_GUI = 'niivue'

/** `?gui=` is for developers: it also shows what the commands of the host do. */
const isDeveloper = new URLSearchParams(window.location.search).has('gui')

/** A GUI on the page with the commands the host adds to it. */
type MountedGui = GuiHandle<ExtendedNiivue> & ViewerCommands

function createViewer(): ExtendedNiivue {
  const nv = new ExtendedNiivue({
    primaryDragMode: DRAG_MODE.crosshair,
    crosshairWidth: 1,
    isDragDropEnabled: false,
  })
  nv.key = Math.random()
  nv.isNew = false
  return nv
}

function describe({ mm, values }: SceneLocation): string {
  const place = mm.map((value) => value.toFixed(1)).join(' x ')
  return `${place} mm = ${values.map(({ value }) => value ?? '-').join(', ')}`
}

/**
 * Host for exchangeable GUIs: it owns the scenes and a small toolbar, and drives
 * whichever GUI is shown through the interface of `@niivue/viewer-gui` only. It
 * starts with the GUI the user opened on the scenes of the app, or else with the
 * app and then the GUI of `?gui=<id>`, once the images of the URL are loaded.
 */
export function GuiHost({
  appProps,
  Page,
  start,
}: {
  appProps: AppProps
  Page: ComponentType<{ appProps: AppProps }>
  start?: { id: string; scenes: Scenes<ExtendedNiivue> }
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const guiRef = useRef<MountedGui | null>(null)
  const viewersRef = useRef<{
    all(): ExtendedNiivue[]
    /** The instance of the scene the user works in. */
    active(): ExtendedNiivue | undefined
  }>({ all: () => [], active: () => undefined })
  /** The checksums of the masks that are in a file. */
  const savedMasks = useMemo(() => new WeakMap<ExtendedNiivue, Set<number>>(), [])
  // The app's GUI has no drawing tools, so a mask only it has shown counts as saved.
  const isSavedMask = (nv: ExtendedNiivue, checksum: number) =>
    savedMasks.get(nv)?.has(checksum) ?? true
  const hasUnsavedMask = (nv: ExtendedNiivue) =>
    savedMasks.has(nv) && maskChecksums(nv).some((checksum) => !isSavedMask(nv, checksum))
  const maskKeeper = useMemo(
    () => (appProps.settings.value.keepsUnsavedMasks ? createMaskKeeper(isSavedMask) : null),
    [],
  )
  const keepMasks = (nv = viewersRef.current.active(), delay?: number) => {
    if (nv) {
      maskKeeper?.check(nv, delay)
    }
  }
  const subscriptionsRef = useRef<Disposable[]>([])
  const openRef = useRef((_id: string) => {})
  const ownGui = useMemo(() => {
    const menu = { guis: otherGuis, open: (id: string) => openRef.current(id) }
    const PageWithMenu = (props: { appProps: AppProps }) => (
      <OtherGuis.Provider value={menu}>
        <Page {...props} />
      </OtherGuis.Provider>
    )
    return createOwnGui(appProps, PageWithMenu)
  }, [])
  // An app can have a saver of its own, which its GUI sets and clears while it is shown.
  const appSaver = useMemo(currentFileSaver, [])
  const saveFile: typeof saveInHost = (bytes, name, mimeType, source) =>
    appSaver === pageFileSaver
      ? saveInHost(bytes, name, mimeType, source)
      : appSaver(bytes, name, mimeType)
  const guis = useMemo<GuiEntry[]>(
    () => [{ id: OWN_GUI, label: 'NiiVue', load: async () => ownGui }, ...otherGuis],
    [],
  )
  const shown = useSignal(0)
  const isBusy = useSignal(true)
  const isModified = useSignal(false)
  const canSaveMask = useSignal(false)
  const isRadiological = useSignal(false)
  const location = useSignal('')
  const message = useSignal('')

  /** One action at a time, with its failure shown. */
  const run = async (action: () => Promise<void>) => {
    isBusy.value = true
    message.value = ''
    try {
      await action()
    } catch (error) {
      console.error(error)
      const text = error instanceof Error ? error.message : String(error)
      if (shown.value === 0) {
        showBriefly(message, text)
      } else {
        message.value = text
      }
    } finally {
      isBusy.value = false
    }
  }

  /** Shows the app again with the same images if another GUI fails to start. */
  const mount = async (
    gui: ViewerGui<ExtendedNiivue>,
    { viewers, active }: Scenes<ExtendedNiivue>,
  ) => {
    const scenes =
      viewers.length > 0 ? { viewers, active } : { viewers: [createViewer()], active: 0 }
    const container = document.createElement('div')
    container.className = 'h-full w-full'
    containerRef.current!.replaceChildren(container)
    viewersRef.current = {
      all: () => scenes.viewers,
      active: () => scenes.viewers[scenes.active],
    }
    for (const nv of scenes.viewers) {
      if (gui !== ownGui && !savedMasks.has(nv)) {
        savedMasks.set(nv, new Set(maskChecksums(nv)))
      }
    }
    let handle: GuiHandle<ExtendedNiivue>
    try {
      handle = await gui.mount(container, { scenes, saveFile: appSaver })
    } catch (error) {
      if (gui === ownGui) {
        throw error
      }
      console.error(error)
      const { label } = guis[shown.value]!
      await Promise.allSettled(scenes.viewers.map(releaseCanvas))
      shown.value = 0
      await mount(ownGui, scenes)
      const reason = error instanceof Error ? error.message : error
      showBriefly(message, `${label} could not be opened: ${reason}`)
      return
    }
    // They act on the scenes, not on the GUI. Another GUI shows the active one only.
    shownElsewhere.nv = gui === ownGui ? null : scenes.viewers[scenes.active]!
    const commands =
      gui === ownGui
        ? createViewerCommands(appProps)
        : createActiveSceneCommands(scenes.viewers[scenes.active]!)
    guiRef.current = { ...commands, ...handle }
    if (gui === ownGui) {
      const { nvArray, selection } = appProps
      viewersRef.current = {
        all: () => nvArray.value,
        active: () => nvArray.value[selection.value[0] ?? 0] ?? nvArray.value[0],
      }
    }
    canSaveMask.value = hasMask(viewersRef.current.active())
    // For E2E tests, in place of the commands of the own GUI alone.
    ;(window as any).viewerClient = guiRef.current
    subscriptionsRef.current = [
      guiRef.current.on('locationChanged', (at) => (location.value = describe(at))),
      guiRef.current.on('documentChanged', () => {
        isModified.value = true
        canSaveMask.value = hasMask(viewersRef.current.active())
        keepMasks()
      }),
    ]
  }

  /** The scene the user works in, which the toolbar means. */
  const activeScene = async () => {
    const scenes = await guiRef.current!.describeScenes()
    return scenes.find(({ isActive }) => isActive)
  }

  const readRadiological = async () => {
    const active = await activeScene()
    isRadiological.value =
      active !== undefined &&
      !active.error &&
      (await guiRef.current!.getView({ scene: active.scene })).radiological
  }

  const show = async (index: number) => {
    // Loaded first, so that a failure leaves the GUI that is shown.
    const next = await guis[index]!.load()
    const old = guiRef.current!
    subscriptionsRef.current.forEach((subscription) => subscription.dispose())
    const scenes = await old.unmount()
    shown.value = index
    await mount(next, scenes)
    await readRadiological()
  }

  const save = async () => {
    const nv = viewersRef.current.active()
    const document = guiRef.current!.getDocument({ scene: (await activeScene())?.scene })
    const checksums = nv ? maskChecksums(nv) : []
    const bytes = new Uint8Array(await document)
    if ((await saveFile(bytes, 'scene.nvd', 'application/octet-stream', sourceOf(nv))) !== null) {
      isModified.value = false
      checksums.forEach((checksum) => savedMasks.get(nv!)?.add(checksum))
      keepMasks(nv, 0)
    }
  }

  const saveMasks = async () => {
    const nv = viewersRef.current.active()!
    for (const { name, bytes, checksum } of await maskFiles(nv)) {
      if ((await saveFile(bytes, name, 'application/gzip', sourceOf(nv))) !== null) {
        savedMasks.get(nv)?.add(checksum)
        keepMasks(nv, 0)
      }
    }
  }

  const open = async () => {
    const files = [...(inputRef.current!.files ?? [])]
    inputRef.current!.value = ''
    // The app's GUI opens each file as a scene of its own; the other replaces its scene.
    const replaced = guis[shown.value]!.id === OWN_GUI ? undefined : viewersRef.current.active()
    if (replaced && hasUnsavedMask(replaced) && !confirm('Discard the mask that is not saved?')) {
      return
    }
    await guiRef.current!.openFiles(
      await Promise.all(
        files.map(async (file) => ({ name: file.name, data: await file.arrayBuffer() })),
      ),
    )
    if (replaced) {
      savedMasks.set(replaced, new Set(maskChecksums(replaced)))
      keepMasks(replaced)
    }
    // A scene brings its own settings.
    await readRadiological()
  }

  const setRadiological = async (radiological: boolean) => {
    const scene = (await activeScene())?.scene
    const view = await guiRef.current!.setView({ radiological }, { scene })
    isRadiological.value = view.radiological
  }

  openRef.current = (id) => {
    const index = guis.findIndex((gui) => gui.id === id)
    if (index > 0 && !isBusy.value) {
      run(() => show(index))
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const indexOf = (id: string | null) => guis.findIndex((gui) => gui.id === id)
    run(async () => {
      if (start) {
        const index = indexOf(start.id)
        const gui = await guis[index]!.load()
        shown.value = index
        await mount(gui, start.scenes)
        await readRadiological()
        return
      }
      await mount(ownGui, { viewers: [], active: 0 })
      const index = indexOf(params.get('gui'))
      if (index > 0) {
        if (params.has('images')) {
          await imagesLoaded(appProps)
        }
        await show(index)
      }
    })
  }, [])

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (viewersRef.current.all().some(hasUnsavedMask)) {
        e.preventDefault()
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  const isOwnShown = shown.value === 0
  const status = [
    message.value || (isDeveloper && location.value),
    isModified.value && isDeveloper && '(modified)',
  ]
    .filter(Boolean)
    .join(' ')
  const button = (label: string, onClick: () => void) => (
    <button type="button" className="nv-gui-btn" disabled={isBusy.value} onClick={onClick}>
      {label}
    </button>
  )
  const controls = (
    <>
      {(status || isDeveloper) && <span data-testid="gui-host-status">{status}</span>}
      {isDeveloper && (
        <>
          <label>
            <input
              type="checkbox"
              checked={isRadiological.value}
              disabled={isBusy.value}
              onChange={(e) => run(() => setRadiological(e.currentTarget.checked))}
            />{' '}
            Radiological
          </label>
          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            data-testid="gui-host-files"
            onChange={() => run(open)}
          />
          {button('Open', () => inputRef.current!.click())}
          {button('Save', () => run(save))}
        </>
      )}
      {canSaveMask.value && button('Save mask to file', () => run(saveMasks))}
    </>
  )
  const hasControls = isDeveloper || canSaveMask.value || !!status
  return (
    <div className={isOwnShown ? 'h-full w-full' : 'nv-gui-frame'} data-testid="gui-host">
      {!isOwnShown && (
        <div className="nv-gui-bar" data-testid="gui-controls">
          <button
            type="button"
            data-testid="gui-back"
            className="nv-gui-btn nv-gui-back"
            disabled={isBusy.value}
            onClick={() => run(() => show(0))}
          >
            &larr; Back to NiiVue
          </button>
          <span className="nv-gui-name">{guis[shown.value]!.label} (experimental)</span>
          {controls}
        </div>
      )}
      <div
        ref={containerRef}
        key="content"
        className={isOwnShown ? 'h-full w-full' : 'nv-gui-content'}
        data-testid={`gui-${guis[shown.value]!.id}`}
        data-busy={isBusy.value}
      />
      {isOwnShown && hasControls && (
        <div className="nv-gui-controls" data-testid="gui-controls">
          {controls}
        </div>
      )}
    </div>
  )
}

/** The app opens the images of the URL through its own messages, not through the host. */
function imagesLoaded({ nvArray }: AppProps): Promise<void> {
  return new Promise((resolve) => {
    const stop = nvArray.subscribe((viewers) => {
      if (viewers.length > 0 && viewers.every((nv) => nv.isLoaded || nv.loadError)) {
        resolve()
        queueMicrotask(() => stop())
      }
    })
  })
}
