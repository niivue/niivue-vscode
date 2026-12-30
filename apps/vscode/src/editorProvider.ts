import * as vscode from 'vscode'
import { CITATION_DOI_URL, CITATION_SHORT } from './citation'
import { NiiVueDocument } from './document'
import { getHtmlForWebview } from './html'
import type { MaskCopies } from './maskCopies'

export class NiiVueEditorProvider implements vscode.CustomReadonlyEditorProvider<NiiVueDocument> {
  public static register(context: vscode.ExtensionContext): vscode.Disposable {
    return vscode.window.registerCustomEditorProvider(
      NiiVueEditorProvider.viewType,
      new NiiVueEditorProvider(context),
      {
        webviewOptions: {
          retainContextWhenHidden: true,
        },
        supportsMultipleEditorsPerDocument: false,
      },
    )
  }

  private static readonly viewType = 'niiVue.default'
  static maskCopies?: MaskCopies
  /** The files a viewer shows, by the `uri` they were sent with. */
  private static readonly sentFiles = new WeakMap<vscode.Webview, Map<string, vscode.Uri>>()

  /** The panels whose viewer is running, with what each one opened. */
  static readonly readyPanels = new Map<vscode.WebviewPanel, vscode.Uri>()
  private static readonly panelReady = new vscode.EventEmitter<vscode.WebviewPanel>()
  /** Fires again for a panel whose viewer was reloaded, as when its tab moves to another window. */
  static readonly onPanelReady = NiiVueEditorProvider.panelReady.event

  private readonly webviews = new WebviewCollection()

  constructor(private readonly _context: vscode.ExtensionContext) {}

  async openCustomDocument(uri: vscode.Uri): Promise<NiiVueDocument> {
    console.log(`Opening document ${uri}`)
    return new NiiVueDocument(uri)
  }

  private static async createPanel(
    context: vscode.ExtensionContext,
    viewType: string,
    tabName: string,
    uri: vscode.Uri,
  ) {
    const panel = vscode.window.createWebviewPanel(viewType, tabName, vscode.ViewColumn.One, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: NiiVueEditorProvider.localResourceRoots(context.extensionUri),
    })
    panel.webview.html = await getHtmlForWebview(panel.webview, context.extensionUri)
    const editor = new NiiVueEditorProvider(context)
    editor.webviews.add(uri, panel)
    NiiVueEditorProvider.addCommonListeners(panel, uri)
    return panel
  }

  private static postInitSettings(panel: vscode.WebviewPanel) {
    const config = vscode.workspace.getConfiguration('niivue')
    const showCrosshairs = config.get<boolean>('showCrosshairs', true)
    const interpolation = config.get<boolean>('interpolation', true)
    const colorbar = config.get<boolean>('colorbar', false)
    const radiologicalConvention = config.get<boolean>('radiologicalConvention', false)
    const zoomDragMode = config.get<boolean>('zoomDragMode', false)
    const defaultVolumeColormap = config.get<string>('defaultVolumeColormap', 'gray')
    const defaultOverlayColormap = config.get<string>('defaultOverlayColormap', 'redyell')
    const defaultOverlayOpacity = config.get<number>('defaultOverlayOpacity', 0.5)
    const defaultMeshOverlayColormap = config.get<string>('defaultMeshOverlayColormap', 'hsv')

    panel.webview.postMessage({
      type: 'initSettings',
      body: {
        showCrosshairs,
        interpolation,
        colorbar,
        radiologicalConvention,
        zoomDragMode,
        defaultVolumeColormap,
        defaultOverlayColormap,
        defaultOverlayOpacity,
        defaultMeshOverlayColormap,
        keepsUnsavedMasks: !!NiiVueEditorProvider.maskCopies,
      },
    })
  }

  public static async createOrShow(context: vscode.ExtensionContext, uri: vscode.Uri) {
    const name = vscode.Uri.parse(uri.toString()).path.split('/').pop()
    const tabName = name ? `web: ${name}` : 'NiiVue Web Panel'
    this.createPanel(context, 'niivue.webview', tabName, uri).then((panel) => {
      let isImageSent = false
      panel.webview.onDidReceiveMessage(async (e) => {
        if (e.type === 'ready' && !isImageSent) {
          isImageSent = true
          this.postInitSettings(panel)
          await NiiVueEditorProvider.sendInitialImage(uri, panel.webview)
        }
      })
    })
  }

  public static async createOrShowDcmFolder(context: vscode.ExtensionContext, uri: vscode.Uri) {
    const name = vscode.Uri.parse(uri.toString()).path.split('/').pop()
    const tabName = name ? name : 'NiiVue DICOM'
    this.createPanel(context, 'niivue.webview', tabName, uri).then((panel) => {
      let isImageSent = false
      panel.webview.onDidReceiveMessage(async (e) => {
        if (e.type === 'ready' && !isImageSent) {
          isImageSent = true
          this.postInitSettings(panel)
          NiiVueEditorProvider.openDcmFolder(uri, panel)
        }
      })
    })
  }

  public static async createCompareView(context: vscode.ExtensionContext, items: any) {
    const uris = items.map((item: any) => vscode.Uri.parse(item))
    this.createPanel(context, 'niivue.compare', 'NiiVue Compare Panel', uris[0]).then((panel) => {
      let isImageSent = false
      panel.webview.onDidReceiveMessage(async (e) => {
        if (e.type === 'ready' && !isImageSent) {
          isImageSent = true
          this.postInitSettings(panel)
          panel.webview.postMessage({
            type: 'initCanvas',
            body: { n: uris.length },
          })
          for (const uri of uris) {
            const body = await NiiVueEditorProvider.uriToImageBody(uri, panel.webview)
            panel.webview.postMessage({ type: 'addImage', body })
          }
        }
      })
    })
  }

  /**
   * `sourceUri` is what the panel opened; saved files default to its folder, or to
   * that of the image they belong to when the viewer names it (`source`).
   */
  private static addCommonListeners(panel: vscode.WebviewPanel, sourceUri: vscode.Uri) {
    const sentFile = (body?: { source?: string }) =>
      NiiVueEditorProvider.sentFiles.get(panel.webview)?.get(body?.source ?? '')
    // With its folder, as images side by side often have the same name.
    const ofFile = <T extends { image: string; source?: string }>(body: T): T => {
      const file = sentFile(body)
      return file ? { ...body, image: NiiVueEditorProvider.shortPath(file) } : body
    }
    panel.onDidDispose(() => {
      NiiVueEditorProvider.readyPanels.delete(panel)
      return NiiVueEditorProvider.maskCopies?.viewerGone(panel)
    })
    panel.webview.onDidReceiveMessage(async (e) => {
      switch (e.type) {
        case 'ready':
          NiiVueEditorProvider.readyPanels.set(panel, sourceUri)
          NiiVueEditorProvider.panelReady.fire(panel)
          // Also comes when the tab moved to another window, which starts the viewer anew.
          await NiiVueEditorProvider.maskCopies?.viewerGone(panel)
          return
        case 'maskCopyPending':
          NiiVueEditorProvider.maskCopies?.copyPending(panel, ofFile(e.body))
          return
        case 'maskCopyDone':
          NiiVueEditorProvider.maskCopies?.copyDone(panel, ofFile(e.body))
          return
        case 'unsavedMasks':
          await NiiVueEditorProvider.maskCopies?.keep(
            panel,
            sentFile(e.body) ?? sourceUri,
            ofFile(e.body),
          )
          return
        case 'addOverlay':
          vscode.window
            .showOpenDialog({
              canSelectFiles: true,
              canSelectFolders: false,
              // Several .label files make one layer with a color per label.
              canSelectMany: e.body.type === 'addMeshOverlay',
              openLabel: 'Open Overlay',
              // filters: fileTypes // doesn't work properly in remote
            })
            .then(async (uris) => {
              if (uris && uris.length > 0) {
                const files = await Promise.all(
                  uris.map((uri) => NiiVueEditorProvider.uriToImageBody(uri, panel.webview)),
                )
                const body =
                  files.length === 1
                    ? files[0]
                    : { uri: files.map((f) => f.uri), data: files.map((f) => f.data) }
                panel.webview.postMessage({
                  type: e.body.type,
                  body: { ...body, index: e.body.index },
                })
              }
            })
          return
        case 'addImages':
          vscode.window
            .showOpenDialog({
              canSelectFiles: true,
              canSelectFolders: false,
              canSelectMany: true,
              openLabel: 'Open Images',
              // filters: fileTypes
            })
            .then(async (uris) => {
              if (uris) {
                panel.webview.postMessage({
                  type: 'initCanvas',
                  body: { n: uris.length },
                })
                for (const uri of uris) {
                  if (/\.(mhd|nhdr)$/i.test(uri.path)) {
                    // MHD and NHDR need paired .raw resolution; handled separately.
                    await NiiVueEditorProvider.sendMhdMessage(uri, panel.webview)
                  } else {
                    const body = await NiiVueEditorProvider.uriToImageBody(uri, panel.webview)
                    panel.webview.postMessage({ type: 'addImage', body })
                  }
                }
              }
            })
          return
        case 'addDcmFolder':
          vscode.window
            .showOpenDialog({
              canSelectFiles: false,
              canSelectFolders: true,
              canSelectMany: false,
              openLabel: 'Open DICOM Folder',
            })
            .then(async (folderUri) => {
              if (folderUri) {
                NiiVueEditorProvider.openDcmFolder(folderUri[0], panel)
              }
            })
          return
        case 'openDocument':
          await NiiVueEditorProvider.openDocument(panel)
          return
        case 'saveFile':
          {
            const path = await NiiVueEditorProvider.saveFile(e.body, sentFile(e.body) ?? sourceUri)
            if (e.body?.id) {
              panel.webview.postMessage({ type: 'fileSaved', body: { id: e.body.id, path } })
            }
          }
          return
      }
    })
  }

  /**
   * Let the user pick a scene document and send it to the webview like an
   * image; the webview recognizes the name and loads it as a scene.
   */
  static async openDocument(panel: vscode.WebviewPanel): Promise<void> {
    const uris = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
      openLabel: 'Open Document',
      filters: { 'NiiVue Documents': ['nvd', 'json'], 'All Files': ['*'] },
    })
    if (!uris || uris.length === 0) {
      return
    }
    try {
      const body = await NiiVueEditorProvider.uriToImageBody(uris[0], panel.webview)
      panel.webview.postMessage({ type: 'initCanvas', body: { n: 1 } })
      panel.webview.postMessage({ type: 'addImage', body })
    } catch (error) {
      vscode.window.showErrorMessage(
        `Could not open ${uris[0].path.split('/').pop()}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }
  }

  private static readonly saveFilters = new Map<string, Record<string, string[]>>([
    ['image/png', { 'PNG Image': ['png'] }],
    ['application/json', { 'JSON Document': ['json'] }],
  ])

  /** Filters for types a MIME type does not pin down, by file extension. */
  private static readonly saveFiltersByExtension = new Map<string, Record<string, string[]>>([
    ['.nvd', { 'NiiVue Document': ['nvd'] }],
  ])

  /**
   * Save a file the webview produced (e.g. a screenshot), since a webview
   * cannot download. The dialog suggests the opened file's folder, or the
   * first workspace folder when that file is not on a writable file system
   * (a web link). Writing through `workspace.fs` also works remotely. Returns the
   * path written, or null when the user cancels or the write fails.
   */
  static async saveFile(
    body: { filename?: unknown; mimeType?: unknown; data?: unknown; cite?: unknown } | undefined,
    sourceUri: vscode.Uri,
  ): Promise<string | null> {
    if (typeof body?.data !== 'string') {
      return null
    }
    // Only a plain name is accepted; directories come from the dialog.
    const suggested = typeof body.filename === 'string' ? body.filename.split(/[/\\]/).pop() : ''
    const filename = suggested && !/^\.\.?$/.test(suggested) ? suggested : 'untitled'
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType : ''
    let name = filename
    try {
      const folder = vscode.workspace.fs.isWritableFileSystem(sourceUri.scheme)
        ? NiiVueEditorProvider.parentDir(sourceUri)
        : vscode.workspace.workspaceFolders?.[0]?.uri
      const extension = /\.[^.]+$/.exec(filename.toLowerCase())?.[0] ?? ''
      const target = await vscode.window.showSaveDialog({
        defaultUri: folder ? vscode.Uri.joinPath(folder, filename) : undefined,
        filters:
          NiiVueEditorProvider.saveFilters.get(mimeType) ??
          NiiVueEditorProvider.saveFiltersByExtension.get(extension),
      })
      if (!target) {
        return null
      }
      name = target.path.split('/').pop() ?? filename
      await vscode.workspace.fs.writeFile(target, NiiVueEditorProvider.base64ToBytes(body.data))
      const saved = `Saved ${NiiVueEditorProvider.plainText(vscode.workspace.asRelativePath(target))}`
      vscode.window.showInformationMessage(
        body.cite === true
          ? `${saved}. If you publish this figure, please cite [${CITATION_SHORT}](${CITATION_DOI_URL}).`
          : saved,
      )
      return target.path
    } catch (error) {
      vscode.window.showErrorMessage(
        NiiVueEditorProvider.plainText(
          `Could not save ${name}: ${error instanceof Error ? error.message : String(error)}`,
        ),
      )
      return null
    }
  }

  /**
   * Text for a notification that must not take part in a link: VS Code turns
   * `[label](target)` into a link (command: links included), and an unmatched
   * `[` would join the link that follows. Square brackets become full-width
   * ones. Paths and file system errors carry folder names anyone can choose.
   */
  static plainText(text: string): string {
    return text.replace(/\[/g, '\uff3b').replace(/\]/g, '\uff3d')
  }

  // atob rather than Buffer: the extension also runs in the browser (vscode.dev).
  private static base64ToBytes(data: string): Uint8Array {
    const binary = atob(data)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    return bytes
  }

  public static async openDcmFolder(folderUri: vscode.Uri, panel: vscode.WebviewPanel) {
    try {
      const series = await NiiVueEditorProvider.collectDicomFolder(folderUri)
      if (series.uris.length > 0) {
        NiiVueEditorProvider.noteSent(panel.webview, series.uris[0], folderUri)
        panel.webview.postMessage({
          type: 'addImage',
          body: { uri: series.uris, data: series.datas },
        })
        return
      }
      // Fallback: nothing sniffed as DICOM (e.g. files that lack the Part 10
      // preamble). Send every file in the folder and let the loader decide.
      const files = await vscode.workspace.fs.readDirectory(folderUri)
      const fileUris = files
        .filter(([, fileType]) => (fileType & vscode.FileType.File) !== 0)
        .map(([name]) => vscode.Uri.joinPath(folderUri, name))
      await NiiVueEditorProvider.checkFolderSize(fileUris)
      if (fileUris.length > 0) {
        NiiVueEditorProvider.noteSent(panel.webview, fileUris[0].toString(), folderUri)
      }
      const data = await Promise.all(
        fileUris.map((uri) =>
          vscode.workspace.fs.readFile(uri).then((d) => NiiVueEditorProvider.toArrayBuffer(d)),
        ),
      )
      panel.webview.postMessage({
        type: 'addImage',
        body: {
          data,
          uri: fileUris.map((u) => u.toString()),
        },
      })
    } catch (error) {
      panel.webview.postMessage({
        type: 'addImage',
        body: {
          uri: folderUri.toString(),
          seriesOf: `${folderUri}/`, // names the folder itself, not a file of it
          loadError: `Could not open ${folderUri.toString(true)}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
      })
    }
  }

  /** Folders are read into memory and posted at once; NiiVue holds at most 2 GB per image. */
  static readonly maxFolderBytes = 2 * 1024 ** 3

  /** Throws, before anything is read, when the files add up to more than `maxFolderBytes`. */
  static async checkFolderSize(uris: vscode.Uri[]): Promise<void> {
    const sizes = await Promise.all(
      uris.map((uri) => vscode.workspace.fs.stat(uri).then((stat) => stat.size, () => 0)),
    )
    const total = sizes.reduce((sum, size) => sum + size, 0)
    if (total > NiiVueEditorProvider.maxFolderBytes) {
      throw new Error(
        `the folder holds ${(total / 1024 ** 3).toFixed(1)} GB of files, ` +
          'more than the 2 GB that can be loaded at once',
      )
    }
  }

  async resolveCustomEditor(
    document: NiiVueDocument,
    webviewPanel: vscode.WebviewPanel,
  ): Promise<void> {
    this.webviews.add(document.uri, webviewPanel)
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: NiiVueEditorProvider.localResourceRoots(this._context.extensionUri),
    }
    webviewPanel.webview.html = await getHtmlForWebview(
      webviewPanel.webview,
      this._context.extensionUri,
    )

    NiiVueEditorProvider.addCommonListeners(webviewPanel, document.uri)

    webviewPanel.webview.onDidReceiveMessage(async (message) => {
      if (message.type === 'ready') {
        NiiVueEditorProvider.postInitSettings(webviewPanel)
        await NiiVueEditorProvider.sendInitialImage(document.uri, webviewPanel.webview)
      }
    })
  }

  /**
   * Extensions the webview can route on its own (mirrors the customEditors
   * selector in package.json plus formats handled by dedicated code paths).
   * Files matching none of these get content-sniffed for DICOM, since DICOM
   * exports often have no extension or a bare UID as the file name.
   */
  private static readonly knownExtensions = [
    '.dcm',
    '.ima',
    '.nii',
    '.nii.gz',
    '.mih',
    '.mif',
    '.mif.gz',
    '.nhdr',
    '.nrrd',
    '.mhd',
    '.mha',
    '.mgh',
    '.mgz',
    '.v',
    '.v16',
    '.vmr',
    '.mz3',
    '.gii',
    '.pial',
    '.white',
    '.inflated',
    '.sphere',
    '.smoothwm',
    '.qsphere',
    '.mnc',
    '.mnc.gz',
    '.npy',
    '.npz',
    '.tif',
    '.tiff',
    '.lsm',
    '.raw',
    '.graphml',
    '.nvd',
    '.nvd.json',
  ]

  static hasKnownExtension(lowerCasePath: string): boolean {
    return NiiVueEditorProvider.knownExtensions.some((ext) => lowerCasePath.endsWith(ext))
  }

  /** DICOM Part 10 magic: a 128-byte preamble followed by "DICM". */
  static isDicomData(data: Uint8Array): boolean {
    return (
      data.byteLength >= 132 &&
      data[128] === 0x44 && // D
      data[129] === 0x49 && // I
      data[130] === 0x43 && // C
      data[131] === 0x4d // M
    )
  }

  /**
   * Build the message body for an `addImage`/overlay payload.  Prefers a
   * webview URI (so NiiVue can stream large volumes) but falls back to reading
   * the file as binary when the URI is not reachable via the webview resource
   * proxy — i.e. files outside `localResourceRoots`, also through a symbolic
   * link, web links, or formats that NiiVue can only ingest as bytes (`.dcm`,
   * `.ima`, `.mnc`).
   *
   * Files without a recognized extension are read and sniffed for the DICOM
   * magic bytes; matches are shipped as binary so the webview routes them
   * through the DICOM loader.
   *
   * MHD files are handled separately by `sendMhdMessage` because they need
   * the paired `.raw` voxel file resolved alongside the header.
   */
  static async uriToImageBody(
    uri: vscode.Uri,
    webview: vscode.Webview,
  ): Promise<{ uri: string; data?: ArrayBuffer }> {
    const body = await NiiVueEditorProvider.readImageBody(uri, webview)
    NiiVueEditorProvider.noteSent(webview, body.uri, uri)
    return body
  }

  /** A DICOM series is sent with the names of all files, of which the viewer names the first. */
  private static noteSent(webview: vscode.Webview, sentUri: string, file: vscode.Uri) {
    const files = NiiVueEditorProvider.sentFiles.get(webview) ?? new Map<string, vscode.Uri>()
    NiiVueEditorProvider.sentFiles.set(webview, files.set(sentUri, file))
  }

  private static async readImageBody(
    uri: vscode.Uri,
    webview: vscode.Webview,
  ): Promise<{ uri: string; data?: ArrayBuffer }> {
    const lowerCasePath = uri.path.toLowerCase()
    if (
      lowerCasePath.endsWith('.dcm') ||
      lowerCasePath.endsWith('.ima') ||
      lowerCasePath.endsWith('.mnc') ||
      !(await NiiVueEditorProvider.isUriAccessible(uri, webview))
    ) {
      const data = await NiiVueEditorProvider.readBytes(uri)
      return {
        data: NiiVueEditorProvider.toArrayBuffer(data),
        uri: NiiVueEditorProvider.withoutQuery(uri).toString(),
      }
    }
    if (!NiiVueEditorProvider.hasKnownExtension(lowerCasePath)) {
      const data = await vscode.workspace.fs.readFile(uri)
      if (NiiVueEditorProvider.isDicomData(data)) {
        return {
          data: NiiVueEditorProvider.toArrayBuffer(data),
          uri: uri.toString(),
        }
      }
    }
    return { uri: webview.asWebviewUri(uri).toString() }
  }

  /**
   * Send the initial image(s) for a freshly opened panel.
   *
   * - MHD and NHDR resolve their detached `.raw` voxel file.
   * - A DICOM file (recognized by extension or by sniffing the file's
   *   content) expands to every DICOM file in the same folder, so a single
   *   clicked slice loads its whole series. dcm2niix groups the slices and
   *   splits a multi-series folder into one volume per series.
   * - Everything else loads as a single image.
   * - A file that cannot be read shows the error in the viewer.
   */
  static async sendInitialImage(uri: vscode.Uri, webview: vscode.Webview): Promise<void> {
    try {
      if (/\.(mhd|nhdr)$/i.test(uri.path)) {
        await NiiVueEditorProvider.sendMhdMessage(uri, webview)
        return
      }
      const name = uri.path.split('/').pop() ?? ''
      if (NiiVueEditorProvider.isDicomCandidateName(name)) {
        try {
          const series = await NiiVueEditorProvider.collectDicomFolderImages(uri)
          if (series) {
            NiiVueEditorProvider.noteSent(webview, series.uris[0], uri)
            webview.postMessage({
              type: 'addImage',
              body: { uri: series.uris, data: series.datas },
            })
            return
          }
        } catch (error) {
          // Fall through to a single-file load if directory scanning fails.
          vscode.window.showWarningMessage(
            NiiVueEditorProvider.plainText(
              `Loading only ${name}: ${error instanceof Error ? error.message : String(error)}`,
            ),
          )
        }
      }
      const body = await NiiVueEditorProvider.uriToImageBody(uri, webview)
      webview.postMessage({ type: 'addImage', body })
    } catch (error) {
      webview.postMessage({
        type: 'addImage',
        body: {
          uri: NiiVueEditorProvider.withoutQuery(uri).toString(),
          loadError: `Could not read ${NiiVueEditorProvider.withoutQuery(uri).toString(true)}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
      })
    }
  }

  /**
   * Cheap name-based pre-filter for DICOM files, used to avoid reading every
   * sibling in a directory. Matches `.dcm`/`.ima`, extension-less names
   * (`IM_0001`), and DICOM UID-style names (digits and dots). Actual content
   * is still verified with `isDicomData` before a file is treated as DICOM.
   */
  static isDicomCandidateName(name: string): boolean {
    const base = (name.split('/').pop() ?? name).toLowerCase()
    if (base.endsWith('.dcm') || base.endsWith('.ima')) {
      return true
    }
    return !base.includes('.') || /^[\d.]+$/.test(base)
  }

  /** The file with the folder it is in. */
  private static shortPath(uri: vscode.Uri): string {
    return uri.path.replace(/\/$/, '').split('/').slice(-2).join('/')
  }

  /** The parent directory of a file URI. */
  private static parentDir(uri: vscode.Uri): vscode.Uri {
    const slashIndex = uri.path.lastIndexOf('/')
    const parentPath = slashIndex >= 0 ? uri.path.substring(0, slashIndex) : ''
    return uri.with({ path: parentPath || '/' })
  }

  /**
   * Read every DICOM file in a directory (name pre-filtered, content
   * verified) and return their URIs and bytes, sorted by URI for a stable
   * slice order. Throws when the candidates exceed `maxFolderBytes`.
   */
  static async collectDicomFolder(
    dirUri: vscode.Uri,
  ): Promise<{ uris: string[]; datas: ArrayBuffer[] }> {
    let entries: [string, vscode.FileType][]
    try {
      entries = await vscode.workspace.fs.readDirectory(dirUri)
    } catch {
      return { uris: [], datas: [] }
    }
    const candidates = entries
      .filter(
        ([name, fileType]) =>
          (fileType & vscode.FileType.File) !== 0 && NiiVueEditorProvider.isDicomCandidateName(name),
      )
      .map(([name]) => vscode.Uri.joinPath(dirUri, name))
    await NiiVueEditorProvider.checkFolderSize(candidates)
    const collected: { uri: string; data: ArrayBuffer }[] = []
    for (const fileUri of candidates) {
      let bytes: Uint8Array
      try {
        bytes = await vscode.workspace.fs.readFile(fileUri)
      } catch {
        continue
      }
      if (!NiiVueEditorProvider.isDicomData(bytes)) {
        continue
      }
      collected.push({ uri: fileUri.toString(), data: NiiVueEditorProvider.toArrayBuffer(bytes) })
    }
    collected.sort((a, b) => (a.uri < b.uri ? -1 : a.uri > b.uri ? 1 : 0))
    return { uris: collected.map((c) => c.uri), datas: collected.map((c) => c.data) }
  }

  /**
   * If `fileUri` is a DICOM file, return every DICOM file in its directory so
   * the whole series loads together. Returns null when the file is not DICOM,
   * so the caller falls back to a single-file load.
   */
  static async collectDicomFolderImages(
    fileUri: vscode.Uri,
  ): Promise<{ uris: string[]; datas: ArrayBuffer[] } | null> {
    let clicked: Uint8Array
    try {
      clicked = await vscode.workspace.fs.readFile(fileUri)
    } catch {
      return null
    }
    if (!NiiVueEditorProvider.isDicomData(clicked)) {
      return null
    }
    const series = await NiiVueEditorProvider.collectDicomFolder(
      NiiVueEditorProvider.parentDir(fileUri),
    )
    if (series.uris.length === 0) {
      // Directory listing failed; load just the clicked file.
      return { uris: [fileUri.toString()], datas: [NiiVueEditorProvider.toArrayBuffer(clicked)] }
    }
    return series
  }

  /**
   * Whether the webview can fetch `uri` itself: inside one of its `localResourceRoots`, both by
   * its path and, as VS Code checks too, after symbolic links are resolved.
   */
  static async isUriAccessible(uri: vscode.Uri, webview: vscode.Webview): Promise<boolean> {
    let roots: readonly vscode.Uri[]
    try {
      roots = webview.options.localResourceRoots ?? []
    } catch {
      // The options of a closed panel throw.
      return false
    }
    return NiiVueEditorProvider.isInsideRoots(uri, roots)
  }

  /** Inside one of the folders, by its path and after symbolic links are resolved. */
  static async isInsideRoots(uri: vscode.Uri, roots: readonly vscode.Uri[]): Promise<boolean> {
    if (!roots.some((root) => NiiVueEditorProvider.isInside(uri, root))) {
      return false
    }
    if (uri.scheme !== 'file') {
      return true
    }
    const resolved = await NiiVueEditorProvider.resolveLinks([uri, ...roots])
    if (!resolved) {
      return true
    }
    const [target, ...realRoots] = resolved
    return !!target && realRoots.some((root) => root && NiiVueEditorProvider.isInside(target, root))
  }

  /** Same scheme *and* authority, so a `file://` root never claims a `vscode-remote://` file. */
  private static isInside(uri: vscode.Uri, root: vscode.Uri): boolean {
    const rootPath = root.path.endsWith('/') ? root.path : `${root.path}/`
    return (
      uri.scheme === root.scheme && uri.authority === root.authority && uri.path.startsWith(rootPath)
    )
  }

  /**
   * The real location of each file or folder, undefined unless it is local and can be resolved.
   * Null in the browser (vscode.dev), which has no fs module and no links to resolve.
   */
  private static async resolveLinks(
    uris: vscode.Uri[],
  ): Promise<(vscode.Uri | undefined)[] | null> {
    let realpath: (path: string) => Promise<string>
    try {
      ;({ realpath } = await import('fs/promises'))
    } catch {
      return null
    }
    return Promise.all(
      uris.map((uri) =>
        uri.scheme === 'file'
          ? realpath(uri.fsPath).then((path) => vscode.Uri.file(path), () => undefined)
          : undefined,
      ),
    )
  }

  /** Fixed when the panel opens; a workspace folder added later is served as bytes. */
  private static localResourceRoots(extensionUri: vscode.Uri): vscode.Uri[] {
    return [extensionUri, ...(vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri)]
  }

  /**
   * Parse an MHD `ElementDataFile` or NHDR `data file` header. Returns the raw reference string
   * (e.g. "sphere.raw") for detached MHDs, or null when the data is embedded
   * (`LOCAL` or the field is absent) — in which case the MHD loads on its own.
   */
  private static getMhdPairedRawRef(mhdText: string): string | null {
    const match = mhdText.match(/^(?:ElementDataFile\s*=|data ?file:)\s*(.+)$/im)
    if (!match) {
      return null
    }
    const raw = match[1].trim().replace(/^["']|["']$/g, '')
    if (!raw || raw.toUpperCase() === 'LOCAL') {
      return null
    }
    return raw
  }

  /**
   * Resolve a `getMhdPairedRawRef()` value to a sibling file URI next to the
   * MHD. Restricted to a single basename, with or without `./` — rejects `..`, nested subdirs,
   * and absolute paths so an untrusted MHD cannot reach outside its directory.
   * Returns null if the reference is unsafe; matches the basename-only
   * behaviour of the PWA/Jupyter/Streamlit apps.
   */
  private static resolveMhdPairedRawUri(mhdUri: vscode.Uri, ref: string): vscode.Uri | null {
    const segments = ref.replace(/\\/g, '/').split('/').filter((s) => s !== '' && s !== '.')
    if (segments.length !== 1) {
      return null
    }
    const basename = segments[0]
    if (basename === '..') {
      return null
    }
    const slashIndex = mhdUri.path.lastIndexOf('/')
    const parentPath = slashIndex >= 0 ? mhdUri.path.substring(0, slashIndex) : ''
    const parentDir = mhdUri.with({ path: parentPath || '/' })
    return vscode.Uri.joinPath(parentDir, basename)
  }

  /** The voxel file an MHD or NHDR file names, null if it has none the viewer would load. */
  static async pairedDataFile(uri: vscode.Uri): Promise<vscode.Uri | null> {
    const header = new TextDecoder().decode(await NiiVueEditorProvider.readBytes(uri))
    const ref = NiiVueEditorProvider.getMhdPairedRawRef(header)
    return ref ? NiiVueEditorProvider.resolveMhdPairedRawUri(uri, ref) : null
  }

  private static isWebUri(uri: vscode.Uri): boolean {
    return uri.scheme === 'http' || uri.scheme === 'https'
  }

  /**
   * The webview reads the format from the name's extension, so a web link
   * loses its query and fragment, and any credentials, once its bytes are read.
   */
  private static withoutQuery(uri: vscode.Uri): vscode.Uri {
    if (!NiiVueEditorProvider.isWebUri(uri)) {
      return uri
    }
    return uri.with({ authority: uri.authority.replace(/^[^@]*@/, ''), query: '', fragment: '' })
  }

  /** workspace.fs has no http(s) provider, so web links are fetched instead. */
  private static async readBytes(uri: vscode.Uri): Promise<Uint8Array> {
    if (!NiiVueEditorProvider.isWebUri(uri)) {
      return vscode.workspace.fs.readFile(uri)
    }
    let response: Response
    try {
      response = await fetch(uri.toString(true))
    } catch (error) {
      // fetch reports every network failure as "fetch failed" and keeps the reason in cause.
      const cause = (error as { cause?: unknown }).cause
      throw cause instanceof Error ? cause : error
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`.trim())
    }
    return new Uint8Array(await response.arrayBuffer())
  }

  private static toArrayBuffer(data: Uint8Array): ArrayBuffer {
    const buffer = new ArrayBuffer(data.byteLength)
    new Uint8Array(buffer).set(data)
    return buffer
  }

  /**
   * Read an MHD or NHDR file, resolve its paired .raw file, and send an addImage
   * message to the webview with both parts.
   *
   * When both files are accessible via webview URI (local or SSH-remote workspace),
   * the .mhd and .raw webview URIs are sent so NiiVue can fetch them
   * directly.  When one of them is not accessible that way, both files are read
   * and sent as binary buffers.
   */
  static async sendMhdMessage(uri: vscode.Uri, webview: vscode.Webview): Promise<void> {
    const mhdData = await NiiVueEditorProvider.readBytes(uri)
    const mhdText = new TextDecoder().decode(mhdData)
    const rawRef = NiiVueEditorProvider.getMhdPairedRawRef(mhdText)
    const rawUri = rawRef ? NiiVueEditorProvider.resolveMhdPairedRawUri(uri, rawRef) : null

    if (
      (await NiiVueEditorProvider.isUriAccessible(uri, webview)) &&
      (!rawUri || (await NiiVueEditorProvider.isUriAccessible(rawUri, webview)))
    ) {
      const mhdWebviewUri = webview.asWebviewUri(uri).toString()
      const body: Record<string, unknown> = { uri: mhdWebviewUri }
      NiiVueEditorProvider.noteSent(webview, mhdWebviewUri, uri)
      if (rawRef) {
        if (rawUri) {
          body.urlImgData = webview.asWebviewUri(rawUri).toString()
        } else {
          body.loadError = NiiVueEditorProvider.unpairedMhdMessage(uri, rawRef)
        }
      }
      webview.postMessage({ type: 'addImage', body })
    } else {
      const body: Record<string, unknown> = {
        data: NiiVueEditorProvider.toArrayBuffer(mhdData),
        uri: NiiVueEditorProvider.withoutQuery(uri).toString(),
      }
      NiiVueEditorProvider.noteSent(webview, String(body.uri), uri)
      if (rawRef) {
        if (rawUri) {
          try {
            const rawData = await NiiVueEditorProvider.readBytes(rawUri)
            body.pairedData = NiiVueEditorProvider.toArrayBuffer(rawData)
          } catch (error) {
            body.loadError =
              `Missing paired data file at ${rawUri.toString()}: ${
                error instanceof Error ? error.message : String(error)
              }. This is a detached format and requires its referenced voxel file.`
          }
        } else {
          body.loadError = NiiVueEditorProvider.unpairedMhdMessage(uri, rawRef)
        }
      }
      webview.postMessage({ type: 'addImage', body })
    }
  }

  private static unpairedMhdMessage(uri: vscode.Uri, rawRef: string): string {
    const basename = rawRef.replace(/\\/g, '/').split('/').pop() ?? rawRef
    return (
      `Missing paired data file "${basename}" referenced by ${uri.path}. ` +
      `This is a detached format and requires its referenced voxel file ` +
      `to be present next to the header.`
    )
  }
}

class WebviewCollection {
  private readonly _webviews = new Set<{
    readonly resource: string
    readonly webviewPanel: vscode.WebviewPanel
  }>()

  public *get(uri: vscode.Uri): Iterable<vscode.WebviewPanel> {
    const key = uri.toString()
    for (const entry of Array.from(this._webviews)) {
      if (entry.resource === key) {
        yield entry.webviewPanel
      }
    }
  }

  public add(uri: vscode.Uri, webviewPanel: vscode.WebviewPanel) {
    const entry = { resource: uri.toString(), webviewPanel }
    this._webviews.add(entry)

    webviewPanel.onDidDispose(() => {
      this._webviews.delete(entry)
    })
  }
}
