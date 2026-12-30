export interface MenuItems {
  /** Gates the brand "viewer" dropdown (Reset Viewer / About) on standalone
   *  hosts; webview hosts (VS Code, JupyterLab) always get About only. Named
   *  `home` for back-compat: it formerly toggled the standalone Home button,
   *  whose Reset action now lives in the brand menu. */
  home: boolean
  addImage: boolean
  view: boolean
  zoom: boolean
  colorScale: boolean
  overlay: boolean
  header: boolean
  navigation?: boolean
  saveScene?: boolean
  screenshot?: boolean
  /** The setting for the experimental FreeBrowse button, for apps that can show it. */
  freeBrowse?: boolean
}

export interface NiiVueSettings {
  showCrosshairs: boolean
  interpolation: boolean
  colorbar: boolean
  radiologicalConvention: boolean
  zoomDragMode: boolean
  defaultVolumeColormap: string
  defaultOverlayColormap: string
  defaultOverlayOpacity: number
  defaultMeshOverlayColormap: string
  /** Gap in pixels between canvas tiles in the grid layout. Optional so host
   *  apps can omit it; reads fall back to DEFAULT_TILE_SPACING. */
  tileSpacing?: number
  menuItems?: MenuItems
  /** Experimental: a button that shows the images in FreeBrowse. Read once, at the start. */
  freeBrowse?: boolean
  /** Set by a host that keeps the `unsavedMasks` it is sent. */
  keepsUnsavedMasks?: boolean
}

/** Default gap (px) between canvas tiles; also the value used when a host
 *  supplies settings without a tileSpacing field. */
export const DEFAULT_TILE_SPACING = 4

export const defaultSettings: NiiVueSettings = {
  showCrosshairs: true,
  interpolation: true,
  colorbar: false,
  radiologicalConvention: false,
  zoomDragMode: false,
  defaultVolumeColormap: 'gray',
  defaultOverlayColormap: 'redyell',
  defaultOverlayOpacity: 0.5,
  defaultMeshOverlayColormap: 'hsv',
  tileSpacing: DEFAULT_TILE_SPACING,
  menuItems: {
    home: true,
    addImage: true,
    view: true,
    zoom: true,
    colorScale: true,
    overlay: true,
    header: true,
    navigation: true,
    saveScene: true,
    screenshot: true,
  },
}
