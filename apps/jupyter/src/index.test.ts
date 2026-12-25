import { describe, expect, it, vi } from 'vitest'

vi.mock('@jupyterlab/docmanager', () => ({ IDocumentManager: {} }))
vi.mock('@jupyterlab/filebrowser', () => ({ IFileBrowserFactory: {} }))
vi.mock('@jupyterlab/translation', () => ({
  ITranslator: {},
  nullTranslator: { load: () => ({ __: (text: string) => text }) },
}))
vi.mock('./viewer', () => ({
  NiivueViewer: {
    Factory: class {
      widgetCreated = { connect: vi.fn() }
      constructor(readonly options: { fileTypes: string[]; defaultFor: string[] }) {}
    },
  },
}))

import plugin from './index'

function activate() {
  const docRegistry = { addWidgetFactory: vi.fn(), addFileType: vi.fn() }
  const app = {
    serviceManager: {},
    docRegistry,
    commands: { addCommand: vi.fn() },
    contextMenu: { addItem: vi.fn() },
  }
  void plugin.activate(app as any, {}, {}, null)
  const { options } = docRegistry.addWidgetFactory.mock.calls[0][0]
  const registered = new Map<string, string[]>(
    docRegistry.addFileType.mock.calls.map(([type]) => [type.name, type.extensions]),
  )
  return { options, registered }
}

describe('file types', () => {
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
