import { DRAG_MODE } from '@niivue/niivue'
import type { GuiHandle, Scenes, ViewerGui } from '@niivue/viewer-gui'
import type { Disposable, SceneLocation, ViewerCommands } from '@niivue/viewer-protocol'
import { useSignal } from '@preact/signals'
import type { ComponentType } from 'preact'
import { useEffect, useMemo, useRef } from 'preact/hooks'
import type { AppProps } from '../components/AppProps'
import { pageFileSaver, saveInHost } from '../document'
import { ExtendedNiivue } from '../events'
import { createViewerCommands } from '../viewerCommands'
import { createActiveSceneCommands } from './activeSceneCommands'
import { hasMask, maskChecksums, maskFiles, sourceOf } from './mask'
import { createMaskKeeper } from './maskKeeper'
import { createOwnGui } from './ownGui'

interface GuiEntry {
  id: string
  label: string
  load(): Promise<ViewerGui<ExtendedNiivue>>
  /** What the host drives the GUI by. It acts on the scenes, not on the GUI. */
  commandsFor(scenes: Scenes<ExtendedNiivue>): ViewerCommands
}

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
 * whichever GUI is shown through the interface of `@niivue/viewer-gui` only.
 * `?gui=<id>` picks the GUI to start with, once the images of the URL are loaded.
 */
export function GuiHost({
  appProps,
  Page,
}: {
  appProps: AppProps
  Page: ComponentType<{ appProps: AppProps }>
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
  const ownGui = useMemo(() => createOwnGui(appProps, Page), [])
  const guisRef = useRef<GuiEntry[] | null>(null)
  const guis = (guisRef.current ??= [
    {
      id: 'niivue',
      label: 'NiiVue',
      load: async () => ownGui,
      commandsFor: () => createViewerCommands(appProps),
    },
    {
      id: 'freebrowse',
      label: 'FreeBrowse',
      load: async () => (await import('./freeBrowseGui')).freeBrowseGui,
      commandsFor: ({ viewers, active }) => createActiveSceneCommands(viewers[active]!),
    },
  ])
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
      message.value = error instanceof Error ? error.message : String(error)
    } finally {
      isBusy.value = false
    }
  }

  const mount = async (
    gui: ViewerGui<ExtendedNiivue>,
    { commandsFor }: GuiEntry,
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
    const handle = await gui.mount(container, { scenes, saveFile: pageFileSaver })
    guiRef.current = { ...commandsFor(scenes), ...handle }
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
    await mount(next, guis[index]!, scenes)
    shown.value = index
    await readRadiological()
  }

  const save = async () => {
    const nv = viewersRef.current.active()
    const document = guiRef.current!.getDocument({ scene: (await activeScene())?.scene })
    const checksums = nv ? maskChecksums(nv) : []
    const bytes = new Uint8Array(await document)
    if ((await saveInHost(bytes, 'scene.nvd', 'application/octet-stream', sourceOf(nv))) !== null) {
      isModified.value = false
      checksums.forEach((checksum) => savedMasks.get(nv!)?.add(checksum))
      keepMasks(nv, 0)
    }
  }

  const saveMasks = async () => {
    const nv = viewersRef.current.active()!
    for (const { name, bytes, checksum } of await maskFiles(nv)) {
      if ((await saveInHost(bytes, name, 'application/gzip', sourceOf(nv))) !== null) {
        savedMasks.get(nv)?.add(checksum)
        keepMasks(nv, 0)
      }
    }
  }

  const open = async () => {
    const files = [...(inputRef.current!.files ?? [])]
    inputRef.current!.value = ''
    // The app's GUI opens each file as a scene of its own; the other replaces its scene.
    const replaced = guis[shown.value]!.id === 'niivue' ? undefined : viewersRef.current.active()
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

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const start = guis.findIndex(({ id }) => id === params.get('gui'))
    run(async () => {
      await mount(await guis[0]!.load(), guis[0]!, { viewers: [], active: 0 })
      if (start > 0) {
        if (params.has('images')) {
          await imagesLoaded(appProps)
        }
        await show(start)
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

  const next = (shown.value + 1) % guis.length
  const buttonClass = 'rounded bg-blue-700 px-2 py-1 disabled:opacity-50'
  return (
    <div className="h-full w-full">
      <div
        ref={containerRef}
        className="h-full w-full"
        data-testid={`gui-${guis[shown.value]!.id}`}
      />
      <div
        data-testid="gui-host"
        className="fixed bottom-8 right-2 z-50 flex items-center gap-2 rounded bg-gray-900 p-1 text-xs text-white"
      >
        {!isDeveloper ? (
          message.value && <span data-testid="gui-host-status">{message.value}</span>
        ) : (
          <>
            <span data-testid="gui-host-status">
              {message.value || location.value}
              {isModified.value && ' (modified)'}
            </span>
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
            <button
              type="button"
              className={buttonClass}
              disabled={isBusy.value}
              onClick={() => inputRef.current!.click()}
            >
              Open
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={isBusy.value}
              onClick={() => run(save)}
            >
              Save
            </button>
          </>
        )}
        {canSaveMask.value && (
          <button
            type="button"
            className={buttonClass}
            disabled={isBusy.value}
            onClick={() => run(saveMasks)}
          >
            Save mask
          </button>
        )}
        <button
          type="button"
          data-testid="gui-switch"
          title="Experimental: shows the same images in the other viewer"
          className={buttonClass}
          disabled={isBusy.value}
          onClick={() => run(() => show(next))}
        >
          Switch to {guis[next]!.label}
        </button>
      </div>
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
