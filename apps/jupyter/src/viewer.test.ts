import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getOpenFiles = vi.hoisted(() => vi.fn())
const showDialog = vi.hoisted(() => vi.fn())
const showSlide = vi.hoisted(() => vi.fn())

vi.mock('@lumino/widgets', () => ({ Widget: class {} }))
vi.mock('@jupyterlab/apputils', () => ({
  Dialog: { cancelButton: () => ({}), okButton: () => ({}) },
  showDialog,
}))
vi.mock('@jupyterlab/coreutils', () => ({ PathExt: {} }))
vi.mock('@jupyterlab/docmanager', () => ({}))
vi.mock('@jupyterlab/docregistry', () => ({
  ABCWidgetFactory: class {},
  DocumentWidget: class {},
}))
vi.mock('@jupyterlab/filebrowser', () => ({ FileDialog: { getOpenFiles } }))
vi.mock('@jupyterlab/services', () => ({ ServerConnection: {} }))
vi.mock('./slide', () => ({ showSlide }))
vi.mock('./url-utils', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getFileUrl: (_base: string, path: string) => path,
  fetchArrayBuffer: vi.fn(async (path: string) => {
    if (path.startsWith('missing')) {
      throw new Error('404 Not Found')
    }
    return new ArrayBuffer(4)
  }),
}))

import { NoPyramidError } from './tiff'
import { NiivueWidget } from './viewer'

describe('files that cannot be read', () => {
  const postMessage = vi.fn()
  const contentWindow = { postMessage }
  let widget: any
  const send = (data: object) =>
    widget._handleIframeMessage({ source: contentWindow, data } as unknown as MessageEvent)
  const choose = (...paths: string[]) =>
    getOpenFiles.mockResolvedValue({
      button: { accept: true },
      value: paths.map((path) => ({ path })),
    })

  beforeEach(() => {
    postMessage.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    // Without the constructor, which starts the viewer in an iframe.
    widget = Object.assign(Object.create(NiivueWidget.prototype), {
      _iframe: { contentWindow },
      _serverSettings: { baseUrl: '/' },
    })
  })

  it('are reported to the viewer, which keeps the images it shows', async () => {
    choose('missing.nii', 'brain.nii')
    await send({ type: 'addImages' })
    expect(postMessage.mock.calls.map(([message]) => message)).toEqual([
      { type: 'initCanvas', body: expect.anything() },
      {
        type: 'addImage',
        body: { uri: 'missing.nii', loadError: '404 Not Found' },
      },
      { type: 'addImage', body: { uri: 'brain.nii', data: expect.any(ArrayBuffer) } },
    ])
  })

  it('do not stop the other overlays', async () => {
    choose('missing.label', 'lh.V1.label')
    await send({ type: 'addOverlay', body: { type: 'addMeshOverlay', index: 0 } })
    expect(postMessage.mock.calls.map(([message]) => message.body)).toEqual([
      { uri: 'missing.label', loadError: '404 Not Found', index: 0 },
      { uri: ['lh.V1.label'], data: [expect.any(ArrayBuffer)], index: 0 },
    ])
  })
})

describe('large TIFFs', () => {
  const size = 128 * 1024 ** 2

  describe('without a usable pyramid', () => {
    let widget: any

    beforeEach(() => {
      vi.stubGlobal('document', { createElement: () => ({}) })
      widget = Object.assign(Object.create(NiivueWidget.prototype), {
        node: { replaceChildren: vi.fn() },
        _context: { path: 'stack.tif' },
        _docManager: { services: { contents: { get: async () => ({ size }) } } },
        _lifetime: new AbortController(),
        _initializeViewer: vi.fn(),
        _showError: vi.fn(),
      })
    })

    afterEach(() => vi.unstubAllGlobals())

    it('load as a volume only after a click on a button with the size', async () => {
      showSlide.mockRejectedValue(new NoPyramidError('No pyramid'))
      await widget._openTiff()
      const [message, button] = widget._showError.mock.calls[0]
      expect(message).toBe('No pyramid')
      expect(button.textContent).toContain('128 MiB')
      expect(widget._initializeViewer).not.toHaveBeenCalled()
      button.onclick()
      expect(widget._initializeViewer).toHaveBeenCalledOnce()
    })

    it('show other errors without the button', async () => {
      showSlide.mockRejectedValue(new Error('HTTP 403'))
      await widget._openTiff()
      expect(widget._showError).toHaveBeenCalledWith('HTTP 403')
    })
  })

  it.each([true, false])('load as an overlay only when confirmed (%s)', async (accept) => {
    const contentWindow = { postMessage: vi.fn() }
    const widget: any = Object.assign(Object.create(NiivueWidget.prototype), {
      _iframe: { contentWindow },
      _serverSettings: { baseUrl: '/' },
    })
    getOpenFiles.mockResolvedValue({ button: { accept: true }, value: [{ path: 'a.tif', size }] })
    showDialog.mockResolvedValue({ button: { accept } })
    const data = { type: 'addOverlay', body: { type: 'overlay', index: 0 } }
    await widget._handleIframeMessage({ source: contentWindow, data } as unknown as MessageEvent)
    expect(showDialog).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: expect.stringContaining('128 MiB') }),
    )
    expect(contentWindow.postMessage).toHaveBeenCalledTimes(accept ? 1 : 0)
  })
})
