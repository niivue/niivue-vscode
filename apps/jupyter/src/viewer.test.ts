import { beforeEach, describe, expect, it, vi } from 'vitest'

const getOpenFiles = vi.hoisted(() => vi.fn())

vi.mock('@lumino/widgets', () => ({ Widget: class {} }))
vi.mock('@jupyterlab/apputils', () => ({}))
vi.mock('@jupyterlab/coreutils', () => ({ PathExt: {} }))
vi.mock('@jupyterlab/docmanager', () => ({}))
vi.mock('@jupyterlab/docregistry', () => ({
  ABCWidgetFactory: class {},
  DocumentWidget: class {},
}))
vi.mock('@jupyterlab/filebrowser', () => ({ FileDialog: { getOpenFiles } }))
vi.mock('@jupyterlab/services', () => ({ ServerConnection: {} }))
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
