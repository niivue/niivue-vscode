import '../styles/tokens.css'
import './Menu.css'
import { niivueLogo } from '../assets/niivue-logo'
import { DRAG_MODE, SHOW_RENDER, SLICE_TYPE } from '@niivue/niivue'
import type { SceneDocument } from '@niivue/viewer-protocol'
import { Signal, computed, useSignal } from '@preact/signals'
import { useContext, useMemo } from 'preact/hooks'
import { NIIVUE_CORE_SHORTCUTS, UI_SHORTCUTS, formatShortcut } from '../constants/keyboardShortcuts'
import { downloadNvd, downloadSceneJson, saveFile } from '../document'
import {
    ExtendedNiivue,
    addDcmFolderEvent,
    addImagesEvent,
    addOverlayEvent,
    loadDocumentEvent,
    openImageFromURL,
    syncMrsiSignals,
} from '../events'
import { OtherGuis } from '../gui/OtherGuis'
import { useImmediateSignalEffect } from '../hooks/useImmediateSignalEffect'
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts'
import { showCrosshair } from '../sceneSettings'
import { captureScreenshot } from '../screenshot'
import { getImageMetadata, imageBaseName, setVoxelSizeAndOrigin } from '../utility'
import { AboutDialog } from './AboutDialog'
import { CiteDialog } from './CiteDialog'
import { AppInfo, AppProps, SelectionMode } from './AppProps'
import { HeaderBox } from './HeaderBox'
import {
    HeaderDialog,
    ImageSelect,
    MenuEntry,
    StepperEntry,
    ToggleEntry,
    activeMenu,
    toggle,
} from './MenuElements'
import { BarItem, MenuBar } from './MenuBar'
import { DEFAULT_TILE_SPACING } from '../settings'
import { ScalingBox } from './ScalingBox'
import { SaveHint, type SavedFigure } from './SaveHint'

export const Menu = (props: AppProps & { appInfo?: AppInfo }) => {
  const { selection, selectionMode, nvArray, sliceType, hideUI, settings, appInfo } = props
  const isVscode = typeof (globalThis as any).vscode === 'object'

  const otherGuis = useContext(OtherGuis)

  // State
  const headerDialog = useSignal(false)
  const aboutDialog = useSignal(false)
  const citeDialog = useSignal(false)
  const savedFigure = useSignal<SavedFigure | null>(null)
  const selectedOverlayNumber = useSignal(0)
  const overlayMenu = useSignal(false)
  const setHeaderMenu = useSignal(false)
  const interpolation = useSignal(settings.value.interpolation)
  const crosshair = useSignal(settings.value.showCrosshairs)
  const radiologicalConvention = useSignal(settings.value.radiologicalConvention)
  const colorbar = useSignal(settings.value.colorbar)
  const zoomDragMode = useSignal(settings.value.zoomDragMode)
  const tileSpacing = useSignal(settings.value.tileSpacing ?? DEFAULT_TILE_SPACING)
  const selectionActive = useSignal(false)
  const selectMultiple = useSignal(false)

  // Computed
  const multipleVolumes = computed(() => nvArray.value.length > 1)
  const nvArraySelected = computed(() =>
    selectionMode.value != SelectionMode.NONE && selection.value.length > 0
      ? nvArray.value.filter((_, i) => selection.value.includes(i))
      : nvArray.value,
  )
  const isMultiEcho = computed(() =>
    nvArraySelected.value.some((nv) => {
      const meta = getImageMetadata(nv.volumes?.[0])
      return ('nt' in meta && meta.nt > 1) || nv.signals?.length > 0
    }),
  )
  const isVolume = computed(() => nvArraySelected.value[0]?.volumes?.length > 0)
  const isMesh = computed(() => nvArraySelected.value[0]?.meshes?.length > 0)
  const isVolumeOrMesh = computed(() => isVolume.value || isMesh.value)
  const nOverlays = computed(() => {
    const nv = nvArraySelected.value[0]
    if (isVolume.value) {
      return nv.volumes.length - 1
    } else if (isMesh.value) {
      return nv.meshes[0].layers.length
    } else {
      return 0
    }
  })

  const has4D = computed(() =>
    nvArraySelected.value.some((nv) => (nv.volumes?.[0]?.nFrame4D ?? 0) > 1)
  )

  // Effects that occur when state or computed changes
  useImmediateSignalEffect(() => applySelectionModeChange(selectionMode, selectionActive, selectMultiple))
  useImmediateSignalEffect(() => ensureValidSelection(selection, nvArray, selectionMode))
  useImmediateSignalEffect(() => applyInterpolation(nvArray, interpolation))
  useImmediateSignalEffect(() => applyCrosshairWidth(nvArray, crosshair))
  useImmediateSignalEffect(() => applyRadiologicalConvention(nvArray, radiologicalConvention))
  useImmediateSignalEffect(() => applyColorbar(nvArray, colorbar))
  useImmediateSignalEffect(() => applyDragMode(nvArray, zoomDragMode))

  // Sync settings global value to local signals (e.g. for Streamlit)
  useImmediateSignalEffect(() => {
    interpolation.value = settings.value.interpolation
    crosshair.value = settings.value.showCrosshairs
    radiologicalConvention.value = settings.value.radiologicalConvention
    colorbar.value = settings.value.colorbar
    zoomDragMode.value = settings.value.zoomDragMode
    tileSpacing.value = settings.value.tileSpacing ?? DEFAULT_TILE_SPACING
  })

  // Sync local signal changes back to global settings
  useImmediateSignalEffect(() => {
    if (
      settings.value.interpolation !== interpolation.value ||
      settings.value.showCrosshairs !== crosshair.value ||
      settings.value.radiologicalConvention !== radiologicalConvention.value ||
      settings.value.colorbar !== colorbar.value ||
      settings.value.zoomDragMode !== zoomDragMode.value ||
      settings.value.tileSpacing !== tileSpacing.value
    ) {
      settings.value = {
        ...settings.value,
        interpolation: interpolation.value,
        showCrosshairs: crosshair.value,
        radiologicalConvention: radiologicalConvention.value,
        colorbar: colorbar.value,
        zoomDragMode: zoomDragMode.value,
        tileSpacing: tileSpacing.value,
      }
    }
  })

  // Menu Click events
  // "Reset Viewer" (brand menu): drop any loaded scene and query params by
  // navigating back to the bare origin+path, then reload to a clean state.
  const homeEvent = () => {
    const url = new URL(location.href)
    location.href = url.origin + url.pathname
    location.reload()
  }

  const setVoxelSize1AndOrigin0 = async () => {
    await Promise.all(
      nvArraySelected.value.flatMap((nv) =>
        nv.volumes.map((_, i) => setVoxelSizeAndOrigin(nv, [1, 1, 1], [0, 0, 0], [i])),
      ),
    )
    nvArray.value = [...nvArray.value]
  }

  const getTargetIndex = () => {
    // If selectionMode is NONE or selection is empty, default to last canvas
    if (selectionMode.value === SelectionMode.NONE || selection.value.length === 0) {
      return nvArray.value.length - 1
    }
    // Otherwise use the last selected canvas
    return selection.value[selection.value.length - 1]
  }

  // The Overlay menu shows the entries for, and acts on, this one tile. Not a
  // computed: loading changes the tile in place, which would not notify the ones below.
  const getOverlayTarget = () => nvArray.value[getTargetIndex()]
  const targetHasVolume = computed(() => getOverlayTarget()?.volumes?.length > 0)
  const targetHasMesh = computed(() => getOverlayTarget()?.meshes?.length > 0)
  const isOverlay = computed(() => getOverlayTarget()?.volumes?.length > 1)

  const overlayButtonOnClick = () => {
    if (isOverlay.value) replaceLastVolume()
    else if (targetHasVolume.value) addOverlay()
    else addMeshOverlay()
  }

  const addOverlay = () => {
    addOverlayEvent(getTargetIndex(), 'overlay')
  }

  const addMeshOverlay = () => {
    addOverlayEvent(getTargetIndex(), 'addMeshOverlay')
  }

  const addCurvature = () => {
    addOverlayEvent(getTargetIndex(), 'addMeshCurvature')
  }

  const replaceLastVolume = () => {
    addOverlayEvent(getTargetIndex(), 'replaceOverlay')
  }

  const removeLastVolume = async () => {
    const nv = getOverlayTarget()
    await nv.removeVolume(nv.volumes.length - 1)
    syncMrsiSignals(nv)
    nvArray.value = [...nvArray.value]
  }

  const resetZoom = () => {
    nvArray.value.forEach((nv) => {
      // v1: pan/zoom state is a top-level accessor (nv.scene was removed).
      nv.pan2Dxyzmm = [0, 0, 0, 1]
      nv.drawScene()
    })
  }

  const setMultiplanar = () => {
    sliceType.value = SLICE_TYPE.MULTIPLANAR
    nvArraySelected.value.forEach((nv) => {
      // v1: "Multiplanar + Render" shows the planes without the 4D graph.
      nv.isGraphVisible = false
      // A scene document can hide the render tile.
      if (nv.showRender === SHOW_RENDER.NEVER) {
        nv.showRender = SHOW_RENDER.AUTO
      }
      nv.drawScene()
    })
    nvArray.value = [...nvArray.value] // resize the canvases for the graph
  }

  const setTimeSeries = () => {
    crosshair.value = true
    sliceType.value = SLICE_TYPE.MULTIPLANAR
    nvArraySelected.value.forEach((nv) => {
      // v1: "Multiplanar + Timeseries" surfaces the 4D graph in the render tile
      // of the multiplanar view.
      nv.isGraphVisible = true
      nv.graphPosition = 'multiplanar'
      nv.graphNormalizeValues = false
      nv.graphLineAlpha = 1.0
      nv.drawScene()
    })
    nvArray.value = [...nvArray.value] // resize the canvases for the graph
  }

  const openColorScale = (overlayNumber: number) => () => {
    if (isVolume.value) {
      selectedOverlayNumber.value = overlayNumber
    } else if (isMesh.value) {
      selectedOverlayNumber.value = overlayNumber - 1
    } else {
      selectedOverlayNumber.value = 0
    }
    overlayMenu.value = true
  }

  const openColorScaleLastOverlay = () => {
    const layer = nOverlays.value - (isVolume.value ? 0 : 1)
    if (layer < 0) return
    selectedOverlayNumber.value = layer
    overlayMenu.value = true
  }

  const selectAll = () => {
    selectMultiple.value = true
    selection.value = nvArray.value.map((_, i) => i)
  }

  const saveSettings = () => {
    const currentSettings = {
      interpolation: interpolation.value,
      showCrosshairs: crosshair.value,
      radiologicalConvention: radiologicalConvention.value,
      colorbar: colorbar.value,
      zoomDragMode: zoomDragMode.value,
      tileSpacing: tileSpacing.value,
    }
    localStorage.setItem('userSettings', JSON.stringify(currentSettings))
    alert('Settings saved!')
  }

  // Export the active canvas as a NiiVue scene document. v1 scope is a single
  // canvas: the last selected one (VHP plan section 10). Two formats: native
  // CBOR `.nvd`, and NiiVue's readable JSON form as `.nvd.json`.
  const sceneTarget = () => {
    const list = nvArraySelected.value
    const nv = list[list.length - 1]
    if (!nv) return null
    const base = imageBaseName(nv.volumes?.[0]?.name || nv.meshes?.[0]?.name || nv.uri)
    return { nv, base }
  }

  const saveScene = () => {
    const t = sceneTarget()
    if (!t) return
    // v1: serializeDocument() returns the .nvd as CBOR bytes (nv.json() is gone).
    const doc: SceneDocument = t.nv.serializeDocument()
    downloadNvd(doc, `${t.base || 'scene'}.nvd`).catch((error) =>
      console.error('Saving the scene failed:', error),
    )
  }

  const exportSceneJson = () => {
    const t = sceneTarget()
    if (!t) return
    downloadSceneJson(
      t.nv.serializeDocument({ format: 'json' }),
      `${t.base || 'scene'}.nvd.json`,
    ).catch((error) => console.error('Saving the scene failed:', error))
  }

  // PNG of the tiles as laid out on screen: all of them, or just the scene
  // target. Either way the file is named after the scene target.
  const saveScreenshot = async (scope: 'all' | 'selected') => {
    const t = sceneTarget()
    if (!t) return
    try {
      const panels = scope === 'all' ? nvArray.value : [t.nv]
      const png = await captureScreenshot(panels, nvArray.value[0]?.backgroundColor)
      if (!png) return
      const name = `${t.base || 'niivue'}_screenshot.png`
      const location = await saveFile(png, name, 'image/png', { cite: true })
      if (location) savedFigure.value = { location }
    } catch (error) {
      console.error('Screenshot failed:', error)
    }
  }

  const cycleUIVisibility = () => {
    if (hideUI.value === 3) hideUI.value = 2
    else if (hideUI.value === 2) hideUI.value = 0
    else hideUI.value = 3
  }

  const cycleViewMode = () => {
    sliceType.value = (sliceType.value + 1) % 5
  }

  // temporary fix to allow cycling via menu
  const cycleClipPlane = () => {
    nvArraySelected.value.forEach((nv: any) => {
      nv.currentClipPlaneIndex = ((nv.currentClipPlaneIndex || 0) + 1) % 7
      let p = [2, 0, 0]
      switch (nv.currentClipPlaneIndex) {
        case 0:
          p = [2, 0, 0]
          break
        case 1:
          p = [0, 270, 0]
          break
        case 2:
          p = [0, 90, 0]
          break
        case 3:
          p = [0, 0, 0]
          break
        case 4:
          p = [0, 180, 0]
          break
        case 5:
          p = [0, 0, -90]
          break
        case 6:
          p = [0, 0, 90]
          break
      }
      // v1: nv.scene was removed; setClipPlane is the single source of truth
      // (the old scene.clipPlaneDepthAziElev bookkeeping is gone).
      nv.setClipPlane(p)
      nv.drawScene()
    })
  }

  const volumeNext = () => {
    nvArraySelected.value.forEach((nv) => {
      const volume = nv.volumes[0]
      if (volume && volume.nFrame4D && volume.nFrame4D > 1) {
        const nextFrame = Math.min(volume.nFrame4D - 1, (volume.frame4D ?? 0) + 1)
        if (nextFrame !== volume.frame4D) {
          // v1: setFrame4D(id, frame) - id is a string (a loaded volume has one).
          nv.setFrame4D(volume.id!, nextFrame)
        }
      } else if (nv.volumes.length > 1) {
        // Cycle the background: the next volume moves to the bottom, the current
        // background to the top.
        nv.moveVolumeToTop(0)
      }
    })
  }

  const volumePrev = () => {
    nvArraySelected.value.forEach((nv) => {
      const volume = nv.volumes[0]
      if (volume && volume.nFrame4D && volume.nFrame4D > 1) {
        const prevFrame = Math.max(0, (volume.frame4D ?? 0) - 1)
        if (prevFrame !== volume.frame4D) {
          nv.setFrame4D(volume.id!, prevFrame)
        }
      } else if (nv.volumes.length > 1) {
        nv.moveVolumeToBottom(nv.volumes.length - 1)
      }
    })
  }
  
  const crosshairSuperior = () => {
    nvArraySelected.value.forEach((nv) => {
      nv.moveCrosshairInVox(0, 0, 1)
      nv.drawScene()
    })
  }

  const crosshairInferior = () => {
    nvArraySelected.value.forEach((nv) => {
      nv.moveCrosshairInVox(0, 0, -1)
      nv.drawScene()
    })
  }

  const crosshairRight = () => {
    nvArraySelected.value.forEach((nv) => {
      nv.moveCrosshairInVox(1, 0, 0)
      nv.drawScene()
    })
  }

  const crosshairLeft = () => {
    nvArraySelected.value.forEach((nv) => {
      nv.moveCrosshairInVox(-1, 0, 0)
      nv.drawScene()
    })
  }

  const crosshairAnterior = () => {
    nvArraySelected.value.forEach((nv) => {
      nv.moveCrosshairInVox(0, 1, 0)
      nv.drawScene()
    })
  }

  const crosshairPosterior = () => {
    nvArraySelected.value.forEach((nv) => {
      nv.moveCrosshairInVox(0, -1, 0)
      nv.drawScene()
    })
  }

  // H/L/J/K keep NiiVue's own key mapping: in the 3D render view they turn the
  // camera, elsewhere they step the crosshair one voxel.
  const keyStep = (di: number, dj: number) => () => {
    nvArraySelected.value.forEach((nv) => {
      if (nv.sliceType === SLICE_TYPE.RENDER) {
        nv.azimuth = (((nv.azimuth + di) % 360) + 360) % 360
        nv.elevation = Math.max(-90, Math.min(90, nv.elevation - dj))
      } else {
        nv.moveCrosshairInVox(di, dj, 0)
      }
      nv.drawScene()
    })
  }

  // Signal sync handlers
  const toggleInterpolation = () => {
    interpolation.value = !interpolation.value
    settings.value = { ...settings.value, interpolation: interpolation.value }
  }

  const toggleColorbar = () => {
    colorbar.value = !colorbar.value
    settings.value = { ...settings.value, colorbar: colorbar.value }
  }

  const toggleRadiological = () => {
    radiologicalConvention.value = !radiologicalConvention.value
    settings.value = {
      ...settings.value,
      radiologicalConvention: radiologicalConvention.value,
    }
  }

  const toggleCrosshair = () => {
    crosshair.value = !crosshair.value
    settings.value = { ...settings.value, showCrosshairs: crosshair.value }
  }

  const toggleZoomDragMode = () => {
    zoomDragMode.value = !zoomDragMode.value
    settings.value = { ...settings.value, zoomDragMode: zoomDragMode.value }
  }

  const setTileSpacing = (value: number) => {
    tileSpacing.value = value
    settings.value = { ...settings.value, tileSpacing: value }
  }

  // No-op function for informational menu entries
  const noOp = () => {}

  // Setup keyboard shortcuts handlers - wrapped in useMemo to prevent re-creating on every render
  const handlers = useMemo(() => ({
    onViewAxial: () => (sliceType.value = SLICE_TYPE.AXIAL),
    onViewSagittal: () => (sliceType.value = SLICE_TYPE.SAGITTAL),
    onViewCoronal: () => (sliceType.value = SLICE_TYPE.CORONAL),
    onViewRender: () => (sliceType.value = SLICE_TYPE.RENDER),
    onViewMultiplanar: setMultiplanar,
    onViewMultiplanarTimeseries: setTimeSeries,
    onCycleViewMode: cycleViewMode,
    onCycleClipPlane: cycleClipPlane,
    onVolumeNext: volumeNext,
    onVolumePrev: volumePrev,
    onResetView: resetZoom,
    onToggleInterpolation: toggleInterpolation,
    onToggleColorbar: toggleColorbar,
    onToggleRadiological: toggleRadiological,
    onToggleCrosshair: toggleCrosshair,
    onToggleZoomMode: toggleZoomDragMode,
    onAddImage: addImagesEvent,
    onAddOverlay: overlayButtonOnClick,
    onColorscale: openColorScaleLastOverlay,
    onHideUI: cycleUIVisibility,
    onShowHeader: toggle(headerDialog),
    onCrosshairSuperior: crosshairSuperior,
    onCrosshairInferior: crosshairInferior,
    onCrosshairRight: keyStep(1, 0),
    onCrosshairLeft: keyStep(-1, 0),
    onCrosshairAnterior: keyStep(0, 1),
    onCrosshairPosterior: keyStep(0, -1),
  }), [
    sliceType,
    setMultiplanar,
    setTimeSeries,
    cycleViewMode,
    cycleClipPlane,
    volumeNext,
    volumePrev,
    resetZoom,
    toggleInterpolation,
    toggleColorbar,
    toggleRadiological,
    toggleCrosshair,
    toggleZoomDragMode,
    addImagesEvent,
    overlayButtonOnClick,
    openColorScaleLastOverlay,
    cycleUIVisibility,
    headerDialog,
    crosshairSuperior,
    crosshairInferior,
  ])

  useKeyboardShortcuts(handlers)

  // Top-level bar items, expressed as data so the adaptive <MenuBar> can render
  // each either inline or inside the overflow ("More") menu. Visibility folds in
  // both the per-item settings flag and the data-dependent conditions that used
  // to live on the JSX (e.g. isVolume / isVolumeOrMesh).
  const barItems: BarItem[] = [
    {
      key: 'addImage',
      type: 'menu',
      label: 'Add Image',
      visible: !!settings.value.menuItems?.addImage,
      children: (
        <>
          <MenuEntry
            label="File(s)"
            onClick={addImagesEvent}
            shortcut={formatShortcut(UI_SHORTCUTS.ADD_IMAGE)}
          />
          <MenuEntry label="DICOM Folder" onClick={addDcmFolderEvent} />
          <MenuEntry
            label="Example Image"
            onClick={() =>
              openImageFromURL('https://niivue.github.io/niivue-demo-images/mni152.nii.gz')
            }
          />
        </>
      ),
    },
    {
      // NVDocument (.nvd) scene file: Save / Load. Load is also reachable by
      // dropping a `.nvd` or opening one like an image, but the explicit entry
      // pairs naturally with Save here. Webview hosts save and pick files
      // themselves.
      key: 'saveScene',
      type: 'menu',
      label: 'NVDocument',
      visible: !!settings.value.menuItems?.saveScene && isVolumeOrMesh.value,
      children: (
        <>
          <MenuEntry label="Save" onClick={saveScene} />
          <MenuEntry label="Save as JSON" onClick={exportSceneJson} />
          <MenuEntry label="Load" onClick={loadDocumentEvent} />
        </>
      ),
    },
    {
      // Figure export of every tile, or of the selected tile once there is
      // more than one.
      key: 'screenshot',
      type: 'menu',
      label: 'Screenshot',
      visible: !!settings.value.menuItems?.screenshot && isVolumeOrMesh.value,
      children: (
        <>
          <MenuEntry label="All tiles" onClick={() => saveScreenshot('all')} />
          <MenuEntry
            label="Selected tile"
            onClick={() => saveScreenshot('selected')}
            visible={multipleVolumes}
          />
        </>
      ),
    },
    {
      key: 'view',
      type: 'menu',
      label: 'View',
      visible: !!settings.value.menuItems?.view,
      children: (
        <>
          <MenuEntry
            label="Axial"
            onClick={() => (sliceType.value = SLICE_TYPE.AXIAL)}
            shortcut={formatShortcut(UI_SHORTCUTS.VIEW_AXIAL)}
          />
          <MenuEntry
            label="Sagittal"
            onClick={() => (sliceType.value = SLICE_TYPE.SAGITTAL)}
            shortcut={formatShortcut(UI_SHORTCUTS.VIEW_SAGITTAL)}
          />
          <MenuEntry
            label="Coronal"
            onClick={() => (sliceType.value = SLICE_TYPE.CORONAL)}
            shortcut={formatShortcut(UI_SHORTCUTS.VIEW_CORONAL)}
          />
          <MenuEntry
            label="Render"
            onClick={() => (sliceType.value = SLICE_TYPE.RENDER)}
            shortcut={formatShortcut(UI_SHORTCUTS.VIEW_RENDER)}
          />
          <MenuEntry
            label="Multiplanar + Render"
            onClick={setMultiplanar}
            shortcut={formatShortcut(UI_SHORTCUTS.VIEW_MULTIPLANAR)}
          />
          <MenuEntry
            label="Multiplanar + Timeseries"
            onClick={setTimeSeries}
            shortcut={formatShortcut(UI_SHORTCUTS.VIEW_MULTIPLANAR_TIMESERIES)}
            visible={isMultiEcho}
          />
          <hr />
          <MenuEntry
            label="Cycle View Mode"
            onClick={cycleViewMode}
            shortcut={formatShortcut(NIIVUE_CORE_SHORTCUTS.CYCLE_VIEW_MODE)}
            keepOpen={true}
          />
          <MenuEntry
            label="Cycle Clip Plane (3D)"
            onClick={cycleClipPlane}
            shortcut={formatShortcut(NIIVUE_CORE_SHORTCUTS.CYCLE_CLIP_PLANE)}
            keepOpen={true}
          />
          <hr />
          <MenuEntry label="Show All" onClick={() => (hideUI.value = 3)} keepOpen={true} />
          <MenuEntry
            label="Hide UI"
            onClick={() => (hideUI.value = 2)}
            shortcut={formatShortcut(UI_SHORTCUTS.HIDE_UI)}
            keepOpen={true}
          />
          <MenuEntry label="Hide All" onClick={() => (hideUI.value = 0)} keepOpen={true} />
          <hr />
          <StepperEntry
            label="Tile Spacing"
            value={tileSpacing}
            min={0}
            max={32}
            step={2}
            onChange={setTileSpacing}
            format={(v: number) => `${v} px`}
          />
          <hr />
          <MenuEntry
            label="Reset View"
            onClick={resetZoom}
            shortcut={formatShortcut(UI_SHORTCUTS.RESET_VIEW)}
          />
          <hr />
          <ToggleEntry
            label="Interpolation"
            state={interpolation}
            shortcut={formatShortcut(UI_SHORTCUTS.TOGGLE_INTERPOLATION)}
          />
          <ToggleEntry
            label="Colorbar"
            state={colorbar}
            shortcut={formatShortcut(UI_SHORTCUTS.TOGGLE_COLORBAR)}
          />
          <ToggleEntry
            label="Radiological"
            state={radiologicalConvention}
            shortcut={formatShortcut(UI_SHORTCUTS.TOGGLE_RADIOLOGICAL)}
          />
          <ToggleEntry
            label="Crosshair"
            state={crosshair}
            shortcut={formatShortcut(UI_SHORTCUTS.TOGGLE_CROSSHAIR)}
          />
          <hr />
          {!isVscode && <MenuEntry label="Save Settings" onClick={saveSettings} />}
        </>
      ),
    },
    {
      key: 'zoom',
      type: 'toggle',
      label: 'Zoom',
      visible: !!settings.value.menuItems?.zoom,
      state: zoomDragMode,
      shortcut: formatShortcut(UI_SHORTCUTS.TOGGLE_ZOOM_MODE),
    },
    {
      key: 'colorScale',
      type: 'menu',
      label: 'ColorScale',
      visible: !!settings.value.menuItems?.colorScale && isVolumeOrMesh.value,
      children: (
        <>
          {/* The colorscale shortcut opens the last layer; its hint sits there. */}
          <MenuEntry
            label="Volume"
            onClick={openColorScale(0)}
            visible={isVolume}
            shortcut={nOverlays.value === 0 ? formatShortcut(UI_SHORTCUTS.COLORSCALE) : undefined}
          />
          {Array.from({ length: nOverlays.value }, (_, i) => (
            <MenuEntry
              key={i}
              label={`Overlay ${i + 1}`}
              onClick={openColorScale(i + 1)}
              shortcut={
                i === nOverlays.value - 1 ? formatShortcut(UI_SHORTCUTS.COLORSCALE) : undefined
              }
            />
          ))}
        </>
      ),
    },
    {
      key: 'overlay',
      type: 'menu',
      label: 'Overlay',
      visible:
        !!settings.value.menuItems?.overlay && (targetHasVolume.value || targetHasMesh.value),
      // The overlay shortcut adds the first overlay, then replaces the last one
      // (meshes: adds a mesh overlay); its hint sits on that entry.
      children: (
        <>
          <MenuEntry
            label="Add"
            onClick={addOverlay}
            visible={targetHasVolume}
            shortcut={isOverlay.value ? undefined : formatShortcut(UI_SHORTCUTS.ADD_OVERLAY)}
          />
          <MenuEntry
            label="MeshOverlay"
            onClick={addMeshOverlay}
            visible={targetHasMesh}
            shortcut={targetHasVolume.value ? undefined : formatShortcut(UI_SHORTCUTS.ADD_OVERLAY)}
          />
          <MenuEntry label="Curvature" onClick={addCurvature} visible={targetHasMesh} />
          <MenuEntry label="ImageOverlay" onClick={addOverlay} visible={targetHasMesh} />
          <MenuEntry
            label="Replace"
            onClick={replaceLastVolume}
            visible={isOverlay}
            shortcut={formatShortcut(UI_SHORTCUTS.ADD_OVERLAY)}
          />
          <MenuEntry label="Remove" onClick={removeLastVolume} visible={isOverlay} />
        </>
      ),
    },
    {
      key: 'header',
      type: 'menu',
      label: 'Header',
      visible: !!settings.value.menuItems?.header && isVolume.value,
      children: (
        <>
          <MenuEntry
            label="Show Header"
            onClick={toggle(headerDialog)}
            shortcut={formatShortcut(UI_SHORTCUTS.SHOW_HEADER)}
          />
          <MenuEntry label="Set Headers to 1" onClick={setVoxelSize1AndOrigin0} />
          <MenuEntry label="Set Header" onClick={toggle(setHeaderMenu)} />
        </>
      ),
    },
    {
      key: 'navigation',
      type: 'menu',
      label: 'Navigation',
      visible: !!settings.value.menuItems?.navigation && isVolume.value,
      children: (
        <>
          <MenuEntry
            label="Next Volume (4D)"
            onClick={volumeNext}
            shortcut={formatShortcut(NIIVUE_CORE_SHORTCUTS.VOLUME_NEXT)}
            keepOpen={true}
            visible={has4D}
          />
          <MenuEntry
            label="Previous Volume (4D)"
            onClick={volumePrev}
            shortcut={formatShortcut(NIIVUE_CORE_SHORTCUTS.VOLUME_PREV)}
            keepOpen={true}
            visible={has4D}
          />
          <hr />
          <MenuEntry
            label="Crosshair: Right"
            onClick={crosshairRight}
            shortcut={formatShortcut(NIIVUE_CORE_SHORTCUTS.CROSSHAIR_RIGHT)}
            keepOpen={true}
          />
          <MenuEntry
            label="Crosshair: Left"
            onClick={crosshairLeft}
            shortcut={formatShortcut(NIIVUE_CORE_SHORTCUTS.CROSSHAIR_LEFT)}
            keepOpen={true}
          />
          <MenuEntry
            label="Crosshair: Anterior"
            onClick={crosshairAnterior}
            shortcut={formatShortcut(NIIVUE_CORE_SHORTCUTS.CROSSHAIR_ANTERIOR)}
            keepOpen={true}
          />
          <MenuEntry
            label="Crosshair: Posterior"
            onClick={crosshairPosterior}
            shortcut={formatShortcut(NIIVUE_CORE_SHORTCUTS.CROSSHAIR_POSTERIOR)}
            keepOpen={true}
          />
          <MenuEntry
            label="Crosshair: Superior"
            onClick={crosshairSuperior}
            shortcut={formatShortcut(UI_SHORTCUTS.CROSSHAIR_SUPERIOR)}
            keepOpen={true}
          />
          <MenuEntry
            label="Crosshair: Inferior"
            onClick={crosshairInferior}
            shortcut={formatShortcut(UI_SHORTCUTS.CROSSHAIR_INFERIOR)}
            keepOpen={true}
          />
        </>
      ),
    },
  ]

  const moreItems: BarItem[] = [
    {
      key: 'experimental',
      type: 'menu',
      label: 'Experimental',
      visible: !!otherGuis?.guis.length,
      children: otherGuis?.guis.map(({ id, label }) => (
        <MenuEntry key={id} label={label} onClick={() => otherGuis.open(id)} />
      )),
    },
  ]

  return (
    <>
      <div className="nv-topbar">
        <div className="nv-topbar-left">
          <BrandMenu
            showSubtext={!isVscode}
            showReset={!isVscode && !!settings.value.menuItems?.home}
            onReset={homeEvent}
            onAbout={() => (aboutDialog.value = true)}
            onCite={() => (citeDialog.value = true)}
          />
          <MenuBar items={barItems} moreItems={moreItems} />
        </div>
        <div className="nv-topbar-right">
          <ImageSelect label="Select" state={selectionActive} visible={multipleVolumes}>
            <ToggleEntry label="Multiple" state={selectMultiple} />
            <MenuEntry label="Select All" onClick={selectAll} />
          </ImageSelect>
        </div>
      </div>
      <ScalingBox
        selectedOverlayNumber={selectedOverlayNumber}
        overlayMenu={overlayMenu}
        nvArraySelected={nvArraySelected}
        visible={overlayMenu}
      />
      <HeaderBox nvArraySelected={nvArraySelected} nvArray={nvArray} visible={setHeaderMenu} />
      <HeaderDialog nvArraySelected={nvArraySelected} isOpen={headerDialog} />
      <AboutDialog isOpen={aboutDialog} appInfo={appInfo} />
      <CiteDialog isOpen={citeDialog} />
      <SaveHint saved={savedFigure} />
    </>
  )
}

// activeMenu key reserved for the brand dropdown.
const BRAND_KEY = '__brand__'

// The NiiVue logo + wordmark, a dropdown trigger for viewer-level actions:
// About and Cite NiiVue VS Code everywhere, plus Reset Viewer on standalone hosts
// (`showReset`), since reloading a webview host (VS Code, JupyterLab) or an
// embedded Streamlit component would drop the files it was given.
const BrandMenu = ({
  showSubtext,
  showReset,
  onReset,
  onAbout,
  onCite,
}: {
  showSubtext: boolean
  showReset: boolean
  onReset: () => void
  onAbout: () => void
  onCite: () => void
}) => {
  const open = computed(() => activeMenu.value === BRAND_KEY)
  const inner = (
    <>
      <img className="nv-brand-mark" src={niivueLogo} alt="" width={26} height={26} />
      <div className="nv-brand-text">
        <span className="nv-brand-name">NiiVue</span>
        {showSubtext && <span className="nv-brand-sub">Viewer</span>}
      </div>
    </>
  )

  return (
    <div className="relative group">
      <button
        type="button"
        className={`nv-brand nv-brand-trigger${open.value ? ' is-active' : ''}`}
        onClick={(e) => {
          e.stopPropagation()
          activeMenu.value = open.value ? null : BRAND_KEY
        }}
        aria-haspopup="true"
        aria-expanded={open.value}
        title="Viewer menu"
        data-testid="menu-brand"
      >
        {inner}
      </button>
      {open.value && (
        <div className="nv-menu-panel absolute left-0 z-50 min-w-[180px]">
          {showReset && <MenuEntry label="Reset Viewer" onClick={onReset} />}
          <MenuEntry label="About" onClick={onAbout} />
          <MenuEntry label="Cite NiiVue VS Code" onClick={onCite} />
        </div>
      )}
    </div>
  )
}

function applySelectionModeChange(
  selectionMode: Signal<SelectionMode>,
  selectionActive: Signal<boolean>,
  selectMultiple: Signal<boolean>,
) {
  if (!selectionActive.value) selectionMode.value = SelectionMode.NONE
  else if (selectMultiple.value) selectionMode.value = SelectionMode.MULTIPLE
  else selectionMode.value = SelectionMode.SINGLE
}

function ensureValidSelection(
  selection: Signal<number[]>,
  nvArray: Signal<ExtendedNiivue[]>,
  selectionMode: Signal<SelectionMode>,
) {
  if (nvArray.value.length == 0) return
  else if (selectionMode.value == SelectionMode.SINGLE && selection.value.length != 1) {
    selection.value = [0]
  } else if (
    (selectionMode.value == SelectionMode.MULTIPLE || selectionMode.value == SelectionMode.NONE) &&
    selection.value.length == 0
  ) {
    selection.value = nvArray.value.map((_, i) => i)
  }
}

// A document that is loading brings its own settings, which the app takes over.
const withoutLoadingDocument = (nvs: ExtendedNiivue[]) => nvs.filter((nv) => !nv.documentData)

function applyInterpolation(nvArray: Signal<ExtendedNiivue[]>, interpolation: Signal<boolean>) {
  withoutLoadingDocument(nvArray.value).forEach((nv: ExtendedNiivue) => {
    // v1: setter methods became accessor properties.
    if (nv.volumeIsNearestInterpolation != !interpolation.value) {
      nv.volumeIsNearestInterpolation = !interpolation.value
      nv.drawScene()
    }
  })
}

function applyCrosshairWidth(nvArray: Signal<ExtendedNiivue[]>, crosshair: Signal<boolean>) {
  withoutLoadingDocument(nvArray.value).forEach((nv: ExtendedNiivue) => {
    if (nv.crosshairWidth > 0 !== crosshair.value) {
      try {
        showCrosshair(nv, crosshair.value)
      } catch (e) {
        // ignore
      }
      nv.drawScene()
    }
  })
}

function applyRadiologicalConvention(
  nvArray: Signal<ExtendedNiivue[]>,
  radiologicalConvention: Signal<boolean>,
) {
  withoutLoadingDocument(nvArray.value).forEach((nv: ExtendedNiivue) => {
    if (nv.isRadiological != radiologicalConvention.value) {
      nv.isRadiological = radiologicalConvention.value
      nv.drawScene()
    }
  })
}

function applyColorbar(nvArray: Signal<ExtendedNiivue[]>, colorbar: Signal<boolean>) {
  withoutLoadingDocument(nvArray.value).forEach((nv: ExtendedNiivue) => {
    if (nv.isColorbarVisible != colorbar.value) {
      nv.isColorbarVisible = colorbar.value
      nv.drawScene()
    }
  })
}

function applyDragMode(nvArray: Signal<ExtendedNiivue[]>, zoomDragMode: Signal<boolean>) {
  nvArray.value.forEach((nv: ExtendedNiivue) => {
    // v1: the old drag-mode enum/option were replaced by the DRAG_MODE enum +
    // the primaryDragMode accessor.
    if (zoomDragMode.value) nv.primaryDragMode = DRAG_MODE.slicer3D
    else nv.primaryDragMode = DRAG_MODE.crosshair
  })
}
