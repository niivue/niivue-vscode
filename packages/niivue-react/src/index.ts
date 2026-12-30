import './index.css'

export type { AgentMethods } from './agent'
export { AboutDialog } from './components/AboutDialog'
export { App } from './components/App'
export { useAppState } from './components/AppProps'
export type { AppInfo, AppProps, ScalingOpts, SelectionMode } from './components/AppProps'
export { Container } from './components/Container'
export { HeaderBox } from './components/HeaderBox'
export { HomeSection } from './components/HomeSection'
export { ImageDrop } from './components/ImageDrop'
export { Menu } from './components/Menu'
export { NiiVueCanvas } from './components/NiiVueCanvas'
export { ScalingBox } from './components/ScalingBox'
export { StatusBar } from './components/StatusBar'
export { Volume } from './components/Volume'
export { documentFile, downloadNvd, isNvdFile, parseNvd, readNvdFile, saveFile, setFileSaver } from './document'
export type { DocumentSource, FileSaver } from './document'
export * from './events'
export { GuiSwitch } from './gui/GuiSwitch'
export * from './nifti'
export * from './hooks'
export { captureScreenshot } from './screenshot'
export { createSceneCommands, findScene, sceneIdOf } from './sceneCommands'
export type { ShownScenes } from './sceneCommands'
export { adoptSceneSettings } from './sceneSettings'
export * from './settings'
export * from './utility'
export { createViewerCommands, fetchIfRenamed } from './viewerCommands'
export type { GuiContext, GuiHandle, Scenes, ViewerGui } from '@niivue/viewer-gui'
// Re-export the Viewer-Host Protocol contract so apps depend only on
// @niivue/react (the adapter), not on @niivue/viewer-protocol directly.
export type {
  Disposable,
  SceneDescription,
  SceneDocument,
  SceneFile,
  SceneId,
  SceneLocation,
  SceneView,
  ViewerCommands,
  ViewerEvent,
  ViewerEventMap,
} from '@niivue/viewer-protocol'
