import {
  Dialog,
  InputDialog,
  Notification,
  showDialog,
  showErrorMessage,
} from '@jupyterlab/apputils'
import { PathExt } from '@jupyterlab/coreutils'
import { IDocumentManager } from '@jupyterlab/docmanager'
import { ABCWidgetFactory, DocumentRegistry, DocumentWidget } from '@jupyterlab/docregistry'
import { FileDialog } from '@jupyterlab/filebrowser'
import { ServerConnection } from '@jupyterlab/services'
import { type IMessageHandler, type Message, MessageLoop } from '@lumino/messaging'
import { Widget } from '@lumino/widgets'
import { CITATION_DOI_URL } from './citation'
import { isNotFound, savedMessage, saveToWorkspace } from './save-file'
import { isTiff, needsTiles, NoPyramidError } from './tiff'
import { hasFreeBrowse } from './viewer-settings'
import {
  fetchArrayBuffer,
  fetchJson,
  getContentsUrl,
  getFileUrl,
  getJupyterUrl,
  getMhdPairedRawBasename,
  getMhdPairedRawPath,
} from './url-utils'

// FreeSurfer surfaces are named by hemisphere and kind, e.g. lh.pial.
const SURFACE_EXTENSIONS = ['.pial', '.white', '.inflated', '.sphere', '.smoothwm', '.qsphere']
const TRACT_EXTENSIONS = ['.trk', '.tck', '.trx', '.tt.gz']
// Per-vertex data drawn on a surface.
const MESH_LAYER_EXTENSIONS = [
  '.annot',
  '.label',
  '.curv',
  '.crv',
  '.thickness',
  '.area',
  '.sulc',
  '.smp',
  '.stc',
]

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const sizeText = (size?: number | null) =>
  typeof size === 'number' ? `${Math.round(size / 1024 ** 2)} MiB` : 'unknown size'

export class NiivueWidget extends Widget {
  private _context: DocumentRegistry.IContext<DocumentRegistry.IModel>
  protected _iframe: HTMLIFrameElement
  protected _docManager: IDocumentManager
  private _serverSettings: ServerConnection.ISettings
  private readonly _lifetime = new AbortController()
  private _onMessage: (event: MessageEvent) => void
  private _isAskingToClose = false
  private _isCloseConfirmed = false

  constructor(
    context: DocumentRegistry.IContext<DocumentRegistry.IModel>,
    docManager: IDocumentManager,
    serverSettings: ServerConnection.ISettings,
  ) {
    super()
    this._context = context
    this._docManager = docManager
    this._serverSettings = serverSettings
    this.addClass('jp-NiivueWidget')

    this._iframe = document.createElement('iframe')
    this._iframe.style.width = '100%'
    this._iframe.style.height = '100%'
    this._iframe.style.border = 'none'

    this._onMessage = this._handleIframeMessage.bind(this)

    if (isTiff(context.path)) {
      void this._openTiff()
    } else {
      this._initializeViewer()
    }
  }

  private async _openTiff(): Promise<void> {
    const loading = document.createElement('div')
    loading.className = 'jp-NiivueWidget-loading'
    loading.textContent = 'Opening TIFF'
    this.node.replaceChildren(loading)
    let size: number | null | undefined
    try {
      // Context.contentsModel omits the file size in JupyterLab 4.
      const { path } = this._context
      size = (await this._docManager.services.contents.get(path, { content: false })).size
      if (this.isDisposed) {
        return
      }
      if (needsTiles(path, size)) {
        const { showSlide } = await import('./slide')
        if (!this.isDisposed) {
          await showSlide(this.node, path, this._serverSettings, this._lifetime.signal)
        }
      } else {
        this._initializeViewer()
      }
    } catch (error) {
      if (this.isDisposed) {
        return
      }
      if (error instanceof NoPyramidError) {
        const button = document.createElement('button')
        button.className = 'jp-mod-styled jp-mod-accept'
        button.textContent = `Open as volume (loads the whole file, ${sizeText(size)})`
        button.onclick = () => this._initializeViewer()
        this._showError(error.message, button)
      } else {
        this._showError(errorText(error))
      }
    }
  }

  private _initializeViewer(): void {
    try {
      const filePath = this._context.path
      console.log('Initializing this.onResize NiiVue viewer for file:', filePath)

      this.node.replaceChildren(this._iframe)
      const html = this._getHtmlForViewer()

      // Write HTML to iframe
      this._iframe.srcdoc = html

      // Set up message passing from iframe
      window.addEventListener('message', this._onMessage)

      // Set up message passing
      this._iframe.onload = () => {
        console.log('Iframe loaded, initializing viewer')
        // Send initial settings to initialize the app
        setTimeout(() => {
          void this._sendInitSettings()
          // Then send the image
          setTimeout(() => {
            console.log('Sending message with image: ', filePath)
            void this._loadFileAndSend(filePath, 'addImage')
          }, 500)
        }, 100)
      }

      console.log('NiiVue viewer initialized successfully')
    } catch (error) {
      console.error('Failed to initialize NiiVue viewer:', error)
      this._showError(`Failed to initialize viewer: ${errorText(error)}`)
    }
  }

  private _getHtmlForViewer(): string {
    // Use the static file handler we set up in handlers.py
    const scriptPath = getJupyterUrl('lab/extensions/@niivue/jupyter/static/niivue/index.js')
    const cssPath = getJupyterUrl('lab/extensions/@niivue/jupyter/static/niivue/index.css')

    return `<!doctype html>
          <html lang="en">
            <head>
              <meta charset="utf-8" />
              <style>
                /* Embed critical CSS to avoid loading issues */
                body { margin: 0; padding: 0; background: #1a1a1a; color: white; font-family: system-ui, sans-serif; }
                #app { width: 100vw; height: 100vh; }
                .loading { display: flex; justify-content: center; align-items: center; height: 100vh; }
                .error { display: flex; flex-direction: column; justify-content: center; align-items: center; height: 100vh; color: #ff6b6b; }
              </style>
              <link rel="stylesheet" crossorigin href="${cssPath}">
            </head>
            <body class="text-white p-0">
              <div id="app" class="w-screen h-screen">
                <div class="loading">Loading NIfTI viewer...</div>
              </div>
              <script>
                // Mock vscode API for Jupyter environment
                window.vscode = {
                  postMessage: function(message) {
                    window.parent.postMessage(message, '*');
                  }
                };
              </script>
              <script type="module" crossorigin src="${scriptPath}"
                      onerror="document.getElementById('app').innerHTML = '<div class=\\"error\\"><h3>Failed to load NIfTI viewer</h3><p>Could not load the required JavaScript files</p></div>';">
              </script>
            </body>
          </html>`
  }

  protected async _sendInitSettings(): Promise<void> {
    const freeBrowse = await hasFreeBrowse()
    if (this._iframe.contentWindow) {
      const defaultSettings = {
        showCrosshairs: true,
        interpolation: true,
        colorbar: false,
        radiologicalConvention: false,
        zoomDragMode: false,
        defaultVolumeColormap: 'gray',
        defaultOverlayColormap: 'redyell',
        freeBrowse,
      }

      console.log('Sending init settings:', defaultSettings)
      this._iframe.contentWindow.postMessage(
        {
          type: 'initSettings',
          body: defaultSettings,
        },
        '*',
      )
    }
  }

  /**
   * Fetch a file's bytes for an addImage/overlay message. For .mhd and
   * .nhdr files, also resolve and fetch the paired raw file named in the header
   * and include its bytes as `pairedData`. A file that cannot be read gives a
   * body with `loadError`, which the viewer shows in the tile.
   */
  protected async _buildImageBody(filePath: string): Promise<Record<string, unknown>> {
    let buffer: ArrayBuffer
    try {
      buffer = await fetchArrayBuffer(
        getFileUrl(this._serverSettings.baseUrl, filePath),
        this._serverSettings,
      )
    } catch (error) {
      console.error('Error reading file:', error)
      return { uri: filePath, loadError: errorText(error) }
    }
    const body: Record<string, unknown> = { data: buffer, uri: filePath }

    if (/\.(mhd|nhdr)$/i.test(filePath)) {
      const rawBasename = getMhdPairedRawBasename(buffer)
      if (rawBasename) {
        const rawPath = getMhdPairedRawPath(filePath, rawBasename)
        try {
          body.pairedData = await fetchArrayBuffer(
            getFileUrl(this._serverSettings.baseUrl, rawPath),
            this._serverSettings,
          )
        } catch (err) {
          console.warn(`Failed to fetch paired raw file ${rawPath}:`, err)
          body.loadError =
            `Missing paired data file "${rawBasename}" at ${rawPath}. ` +
            'This is a detached format and requires its referenced voxel file.'
        }
      }
    }
    return body
  }

  private _showError(message: string, action?: HTMLElement): void {
    const errorDiv = document.createElement('div')
    errorDiv.className = 'jp-NiivueWidget-error'
    errorDiv.innerHTML = `
      <div style="padding: 20px; text-align: center; color: #d32f2f;">
        <h3>Error Loading Image</h3>
        <p></p>
      </div>
    `
    // File names and server messages must not be read as HTML.
    errorDiv.querySelector('p')!.textContent = message
    if (action) {
      errorDiv.firstElementChild!.append(action)
    }
    this.node.innerHTML = ''
    this.node.appendChild(errorDiv)
  }

  private async _handleIframeMessage(event: MessageEvent): Promise<void> {
    // Only handle messages from our iframe
    if (event.source !== this._iframe.contentWindow) {
      return
    }

    const message = event.data

    switch (message.type) {
      case 'addImages':
        await this._handleAddImages()
        break
      case 'addOverlay':
        await this._handleAddOverlay(message.body)
        break
      case 'addDcmFolder':
        await this._handleAddDcmFolder()
        break
      case 'openDocument':
        await this._handleOpenDocument()
        break
      case 'saveFile':
        await this._saveFile(message.body)
        break
    }
  }

  /** The workspace folder files from the viewer are saved to by default. */
  protected _saveFolder(): string {
    return PathExt.dirname(this._context.path)
  }

  /** Save a file from the viewer into the workspace, asking for the path. */
  private async _saveFile(body: unknown): Promise<void> {
    const contents = this._docManager.services.contents
    const path = await saveToWorkspace(body, this._saveFolder(), {
      askPath: async (suggested) => {
        const result = await InputDialog.getText({
          title: 'Save File',
          label: 'Path in the workspace',
          text: suggested,
          okLabel: 'Save',
        })
        return result.button.accept ? result.value : null
      },
      exists: (path) =>
        contents.get(path, { content: false }).then(
          () => true,
          (error) => {
            if (isNotFound(error)) {
              return false
            }
            throw error
          },
        ),
      confirmReplace: async (path) => {
        const result = await showDialog({
          title: 'Replace File?',
          body: `"${path}" already exists.`,
          buttons: [Dialog.cancelButton(), Dialog.warnButton({ label: 'Replace' })],
        })
        return result.button.accept
      },
      write: async (path, base64) => {
        await contents.save(path, { type: 'file', format: 'base64', content: base64 })
      },
      saved: (path) => {
        const cite = (body as { cite?: unknown } | null)?.cite === true
        Notification.success(savedMessage(path, cite), {
          autoClose: cite ? 10000 : 5000,
          actions: cite
            ? [
                {
                  label: 'Open paper',
                  callback: () => window.open(CITATION_DOI_URL, '_blank', 'noopener'),
                },
              ]
            : [],
        })
      },
      failed: (path, error) => {
        showErrorMessage(`Could not save ${path}`, error as Error)
      },
    })
    const id = (body as { id?: unknown } | null)?.id
    if (id) {
      this._iframe.contentWindow?.postMessage({ type: 'fileSaved', body: { id, path } }, '*')
    }
  }

  /** Let the user pick a scene document; the viewer loads it as a scene. */
  private async _handleOpenDocument(): Promise<void> {
    try {
      const result = await FileDialog.getOpenFiles({
        manager: this._docManager,
        filter: (model) => {
          if (model.type === 'directory') {
            return { score: 1 }
          }
          const name = model.name.toLowerCase()
          return name.endsWith('.nvd') || name.endsWith('.nvd.json') ? { score: 1 } : null
        },
      })
      const filePath = result.button.accept ? result.value?.[0]?.path : undefined
      if (filePath && this._iframe.contentWindow) {
        this._iframe.contentWindow.postMessage({ type: 'initCanvas', body: { n: 1 } }, '*')
        await this._loadFileAndSend(filePath, 'addImage')
      }
    } catch (error) {
      console.error('Error opening file dialog:', error)
    }
  }

  private async _handleAddImages(): Promise<void> {
    // Use JupyterLab's FileDialog to select files from workspace

    try {
      const result = await FileDialog.getOpenFiles({
        manager: this._docManager,
        filter: (model) => {
          // Allow directories for navigation
          if (model.type === 'directory') {
            return { score: 1 }
          }
          // Allow common neuroimaging file extensions
          if (model.type === 'file') {
            const name = model.name.toLowerCase()
            if (
              name.endsWith('.nii') ||
              name.endsWith('.nii.gz') ||
              name.endsWith('.dcm') ||
              name.endsWith('.mgh') ||
              name.endsWith('.mgz') ||
              name.endsWith('.mha') ||
              name.endsWith('.mhd') ||
              name.endsWith('.nrrd') ||
              name.endsWith('.nhdr') ||
              name.endsWith('.mnc') ||
              name.endsWith('.v') ||
              name.endsWith('.v16') ||
              name.endsWith('.tif') ||
              name.endsWith('.tiff') ||
              name.endsWith('.lsm') ||
              name.endsWith('.mz3') ||
              name.endsWith('.gii') ||
              name.endsWith('.nvd') ||
              name.endsWith('.nvd.json') ||
              SURFACE_EXTENSIONS.some((ext) => name.endsWith(ext)) ||
              TRACT_EXTENSIONS.some((ext) => name.endsWith(ext))
            ) {
              return { score: 1 }
            }
          }
          return null
        },
      })

      if (
        result.button.accept &&
        result.value &&
        result.value.length > 0 &&
        this._iframe.contentWindow
      ) {
        // Slides own their viewport and fetch tiles as the user pans.
        const volumes = []
        for (const item of result.value) {
          if (needsTiles(item.path, item.size)) {
            this._docManager.openOrReveal(item.path, NiivueViewer.FACTORY_NAME)
          } else {
            volumes.push(item)
          }
        }
        if (!volumes.length) {
          return
        }
        this._iframe.contentWindow.postMessage(
          {
            type: 'initCanvas',
            body: { n: volumes.length },
          },
          '*',
        )

        for (const item of volumes) {
          const filePath = item.path
          await this._loadFileAndSend(filePath, 'addImage', undefined)
        }
      }
    } catch (error) {
      console.error('Error opening file dialog:', error)
    }
  }

  protected async _loadFileAndSend(
    filePath: string,
    messageType: string,
    body?: any,
  ): Promise<void> {
    const built = await this._buildImageBody(filePath)
    this._iframe.contentWindow?.postMessage({ type: messageType, body: { ...built, ...body } }, '*')
  }

  /** Send overlay files to the viewer; several go in one message. */
  private async _loadOverlaysAndSend(
    paths: string[],
    { type, index }: { type: string; index: number },
  ): Promise<void> {
    if (paths.length === 1) {
      await this._loadFileAndSend(paths[0], type, { index })
      return
    }
    const built = await Promise.all(paths.map((path) => this._buildImageBody(path)))
    const files = built.filter((file) => !file.loadError)
    const bodies: Record<string, unknown>[] = built.filter((file) => file.loadError)
    if (files.length > 0) {
      bodies.push({ uri: files.map((f) => f.uri), data: files.map((f) => f.data) })
    }
    for (const body of bodies) {
      this._iframe.contentWindow?.postMessage({ type, body: { ...body, index } }, '*')
    }
  }

  private async _handleAddOverlay(body: any): Promise<void> {
    // Use JupyterLab's FileDialog to select a file from workspace
    try {
      const result = await FileDialog.getOpenFiles({
        manager: this._docManager,
        filter: (model) => {
          // Allow directories for navigation
          if (model.type === 'directory') {
            return { score: 1 }
          }
          // Allow common neuroimaging file extensions
          if (model.type === 'file') {
            const name = model.name.toLowerCase()
            if (
              name.endsWith('.nii') ||
              name.endsWith('.nii.gz') ||
              name.endsWith('.dcm') ||
              name.endsWith('.mgh') ||
              name.endsWith('.mgz') ||
              name.endsWith('.mha') ||
              name.endsWith('.mhd') ||
              name.endsWith('.nrrd') ||
              name.endsWith('.nhdr') ||
              name.endsWith('.mnc') ||
              name.endsWith('.v') ||
              name.endsWith('.v16') ||
              name.endsWith('.tif') ||
              name.endsWith('.tiff') ||
              name.endsWith('.lsm') ||
              name.endsWith('.mz3') ||
              name.endsWith('.gii') ||
              SURFACE_EXTENSIONS.some((ext) => name.endsWith(ext)) ||
              TRACT_EXTENSIONS.some((ext) => name.endsWith(ext)) ||
              MESH_LAYER_EXTENSIONS.some((ext) => name.endsWith(ext))
            ) {
              return { score: 1 }
            }
          }
          return null
        },
      })

      if (result.button.accept && result.value && result.value.length > 0) {
        // Several .label files make one layer with a color per label.
        const isMulti = body.type === 'addMeshOverlay'
        const selected = result.value.slice(0, isMulti ? undefined : 1)
        const large = selected.find((item) => needsTiles(item.path, item.size))
        if (large) {
          const { button } = await showDialog({
            title: 'Load Large TIFF?',
            body: `An overlay loads the whole file (${sizeText(large.size)}).`,
            buttons: [Dialog.cancelButton(), Dialog.okButton({ label: 'Load' })],
          })
          if (!button.accept) {
            return
          }
        }
        await this._loadOverlaysAndSend(
          selected.map((item) => item.path),
          body,
        )
      }
    } catch (error) {
      console.error('Error opening file dialog:', error)
    }
  }

  private async _handleAddDcmFolder(): Promise<void> {
    // Use JupyterLab's FileDialog to select a directory
    const result = await FileDialog.getExistingDirectory({
      manager: this._docManager,
    })

    if (
      result.button.accept &&
      result.value &&
      result.value.length > 0 &&
      this._iframe.contentWindow
    ) {
      const dirPath = result.value[0].path
      try {
        // List all files in the directory
        const dirData = await fetchJson<any>(
          getContentsUrl(this._serverSettings.baseUrl, dirPath),
          this._serverSettings,
        )
        const files = dirData.content.filter((item: any) => item.type === 'file')

        if (files.length > 0) {
          // Load all files
          const fileBuffers = await Promise.all(
            files.map(async (file: any) => {
              const fileUrl = getFileUrl(this._serverSettings.baseUrl, file.path)
              return fetchArrayBuffer(fileUrl, this._serverSettings)
            }),
          )

          this._iframe.contentWindow.postMessage(
            {
              type: 'addImage',
              body: {
                data: fileBuffers,
                uri: files.map((f: any) => f.name),
              },
            },
            '*',
          )
        }
      } catch (error) {
        console.error('Error reading DICOM folder:', error)
        this._iframe.contentWindow.postMessage(
          {
            type: 'addImage',
            body: { uri: dirPath, loadError: `Could not load DICOM folder: ${errorText(error)}` },
          },
          '*',
        )
      }
    }
  }

  protected onAfterAttach(msg: Message): void {
    super.onAfterAttach(msg)
    // Installed after the hook of the document manager, so it runs first.
    const tab = this.parent instanceof DocumentWidget ? this.parent : this
    MessageLoop.installMessageHook(tab, this._confirmClose)
  }

  /** Ask before a tab with an unsaved mask closes. */
  private readonly _confirmClose = (tab: IMessageHandler, msg: Message): boolean => {
    if (msg.type !== 'close-request' || this._isCloseConfirmed || !this._hasUnsavedMask()) {
      return true
    }
    if (!this._isAskingToClose) {
      this._isAskingToClose = true
      void showDialog({
        title: 'Close Without Saving the Mask?',
        body: 'The mask drawn in this viewer is not saved.',
        buttons: [Dialog.cancelButton(), Dialog.warnButton({ label: 'Close' })],
      })
        .then(({ button }) => {
          if (button.accept) {
            this._isCloseConfirmed = true
            ;(tab as Widget).close()
          }
        })
        .finally(() => {
          this._isAskingToClose = false
        })
    }
    return false
  }

  /** Asks the viewer page as the browser does before it leaves a page. */
  private _hasUnsavedMask(): boolean {
    const event = new Event('beforeunload', { cancelable: true })
    this._iframe.contentWindow?.dispatchEvent(event)
    return event.defaultPrevented
  }

  onResize(): void {
    // Resize is handled by the iframe content
    console.log('Widget resized')
  }

  dispose(): void {
    this._lifetime.abort()
    // Remove message listener
    window.removeEventListener('message', this._onMessage)
    // Cleanup iframe
    if (this._iframe) {
      this._iframe.remove()
    }
    super.dispose()
  }
}

export namespace NiivueViewer {
  export const FACTORY_NAME = 'Niivue Viewer'

  export class Factory extends ABCWidgetFactory<DocumentWidget> {
    private _docManager: IDocumentManager
    private _serverSettings: ServerConnection.ISettings

    constructor(
      options: DocumentRegistry.IWidgetFactoryOptions,
      docManager: IDocumentManager,
      serverSettings: ServerConnection.ISettings,
    ) {
      super(options)
      this._docManager = docManager
      this._serverSettings = serverSettings
    }

    protected createNewWidget(
      context: DocumentRegistry.IContext<DocumentRegistry.IModel>,
    ): DocumentWidget {
      // JupyterLab uses context.canSave to decide whether to copy a file into
      // .ipynb_checkpoints on open, even for a read-only widget.
      Object.defineProperty(context, 'canSave', { value: false, configurable: true })
      const content = new NiivueWidget(context, this._docManager, this._serverSettings)
      const widget = new DocumentWidget({ content, context })
      return widget
    }
  }

  /**
   * Create a compare view widget for multiple images
   */
  export function createCompareView(
    app: any,
    docManager: IDocumentManager,
    selectedItems: any[],
  ): void {
    const widget = new CompareWidget(selectedItems, docManager, app.serviceManager.serverSettings)
    widget.title.label = `Compare (${selectedItems.length} images)`
    widget.title.closable = true

    app.shell.add(widget, 'main')
    app.shell.activateById(widget.id)
  }
}

/**
 * Widget for comparing multiple NIfTI images
 * Shares core functionality with NiivueWidget but initializes with multiple panels
 */
class CompareWidget extends NiivueWidget {
  private _selectedItems: any[]

  constructor(
    selectedItems: any[],
    docManager: IDocumentManager,
    serverSettings: ServerConnection.ISettings,
  ) {
    // Create a dummy context - we won't use it for compare view
    const dummyContext = {
      path: '',
      localPath: '',
      pathChanged: { connect: () => {} },
    } as any

    super(dummyContext, docManager, serverSettings)
    this._selectedItems = selectedItems
    this.removeClass('jp-NiivueWidget')
    this.addClass('jp-NiivueCompareWidget')
    this.id = `niivue-compare-${Date.now()}`

    // Re-initialize for compare mode
    this._initializeCompareView()
  }

  private _initializeCompareView(): void {
    this._iframe.onload = () => {
      console.log('Compare view iframe loaded')
      setTimeout(() => {
        void this._sendInitSettings()
        // Initialize with multiple panels
        if (this._iframe.contentWindow) {
          this._iframe.contentWindow.postMessage(
            {
              type: 'initCanvas',
              body: { n: this._selectedItems.length },
            },
            '*',
          )
        }
        setTimeout(() => {
          this._loadAllImages()
        }, 500)
      }, 100)
    }

    // Trigger onload
    if (this._iframe.contentWindow) {
      this._iframe.onload(new Event('load') as any)
    }
  }

  protected _saveFolder(): string {
    return PathExt.dirname(this._selectedItems[0]?.path ?? '')
  }

  private async _loadAllImages(): Promise<void> {
    for (const item of this._selectedItems) {
      await this._loadFileAndSend(item.path, 'addImage')
    }
  }
}
