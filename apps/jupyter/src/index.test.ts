import { describe, expect, it, vi } from 'vitest'

vi.mock('@jupyterlab/docregistry', () => ({ TextModelFactory: class {} }))
vi.mock('@jupyterlab/docmanager', () => ({ IDocumentManager: {} }))
vi.mock('@jupyterlab/filebrowser', () => ({ IFileBrowserFactory: {} }))
vi.mock('@jupyterlab/translation', () => ({
  ITranslator: {},
  nullTranslator: { load: () => ({ __: (text: string) => text }) },
}))
vi.mock('@jupyterlab/settingregistry', () => ({ ISettingRegistry: {} }))
vi.mock('./viewer', () => ({
  NiivueViewer: {
    FACTORY_NAME: 'Niivue Viewer',
    Factory: class {
      widgetCreated = { connect: vi.fn() }
      constructor(readonly options: { fileTypes: string[]; defaultFor: string[] }) {}
    },
  },
}))

import plugin from './index'

function activate() {
  const docRegistry = { addModelFactory: vi.fn(), addWidgetFactory: vi.fn(), addFileType: vi.fn() }
  const app = {
    serviceManager: {},
    docRegistry,
    commands: { addCommand: vi.fn() },
    contextMenu: { addItem: vi.fn() },
  }
  void plugin.activate(app as any, {}, {}, null, null)
  const { options } = docRegistry.addWidgetFactory.mock.calls[0][0]
  const registered = new Map<string, string[]>(
    docRegistry.addFileType.mock.calls.map(([type]) => [type.name, type.extensions]),
  )
  return { options, registered, model: docRegistry.addModelFactory.mock.calls[0][0] }
}

describe('file types', () => {
  it('offers a metadata-only TIFF viewer without taking over double-click', () => {
    const { options, model } = activate()
    expect(options.fileTypes).toContain('tiff')
    expect(options.defaultFor).not.toContain('tiff')
    expect(options.readOnly).toBe(true)
    expect(options.modelName).toBe(model.name)
    expect(model.fileFormat).toBeNull()
  })

  it.each(['trk', 'tck', 'trx', 'tt.gz'])('opens .%s tractograms in NiiVue by default', (type) => {
    const { options, registered } = activate()
    expect(registered.get(type)).toEqual([`.${type}`])
    expect(options.defaultFor).toContain(type)
  })

  it('registers every type that NiiVue is the default viewer for', () => {
    const { options, registered } = activate()
    expect([...registered.keys()].sort()).toEqual([...options.defaultFor].sort())
  })
})
