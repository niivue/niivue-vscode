import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'fs/promises'
import { request } from 'http'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NiiVueEditorProvider } from '../src/editorProvider'
import { registerMcp } from '../src/mcp'
import * as mcpServer from '../src/mcpServer'
import { startMcpServer, type RunningMcpServer } from '../src/mcpServer'
import { __resetMock, commands, env, EventEmitter, Uri, window, workspace } from './vscode-mock'

const TOKEN = 'a'.repeat(64)
const INITIALIZE = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 't', version: '1' },
  },
})

const editor = NiiVueEditorProvider
const workspaceFile = (path: string) => mcpServer.workspaceFile(path, editor)
const workspaceUri = async (path: string) => (await workspaceFile(path)).uri

let server: RunningMcpServer | undefined

beforeEach(() => {
  __resetMock()
  NiiVueEditorProvider.readyPanels.clear()
})
afterEach(() => {
  server?.dispose()
  server = undefined
})

async function start() {
  server = await startMcpServer({
    editor,
    port: 0,
    token: TOKEN,
    version: '1.0.0',
    isWanted: () => true,
  })
  return server.url
}

/** The status of a raw request, whose headers fetch would not let a test choose. */
function statusOf(url: string, headers: Record<string, string>, method = 'POST') {
  return new Promise<number | undefined>((resolve, reject) => {
    const req = request(
      url,
      {
        method,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...headers,
        },
      },
      (res) => {
        res.resume()
        resolve(res.statusCode)
      },
    )
    req.on('error', reject)
    req.end(method === 'POST' ? INITIALIZE : undefined)
  })
}

async function connect(url: string) {
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
    }),
  )
  return client
}

const VIEW = { slice: 'axial', crosshair: true }

/** A panel whose viewer shows `scenes` and answers other calls with its first scene. */
function openPanel(uri: Uri, { active = true, viewType = 'niiVue.default', scenes = 1 } = {}) {
  const fromViewer = new EventEmitter<unknown>()
  const disposed = new EventEmitter<void>()
  const described = Array.from({ length: scenes }, (_, i) => ({
    scene: `scene-${i + 1}`,
    isActive: i === 0,
    volumes: [],
    meshes: [],
    uri: String(uri),
    isSeries: false,
    isWholeFolder: false,
  }))
  const state = { loading: 0 }
  const calls: { method: string; args: any[] }[] = []
  const panel = {
    active,
    viewType,
    title: uri.path.split('/').pop(),
    onDidDispose: disposed.event,
    reveal: vi.fn(),
    webview: {
      onDidReceiveMessage: fromViewer.event,
      postMessage: vi.fn(({ body: { connection, id, method, args } }: any) => {
        const isListing = method === 'listScenes' || method === 'whenLoaded'
        if (!isListing) calls.push({ method, args })
        const result = isListing
          ? { scenes: described, loading: state.loading }
          : method === 'readVoxel'
            ? { scene: args[0].scene, values: [] }
            : VIEW
        fromViewer.fire({ type: 'agent', body: { connection, id, result } })
      }),
    },
  }
  const ready = () => {
    NiiVueEditorProvider.readyPanels.set(panel as any, uri as any)
    ;(NiiVueEditorProvider as any).panelReady.fire(panel)
  }
  return { panel, ready, disposed, fromViewer, calls, state, described: described as any[] }
}

/** Makes the scenes of a viewer the series of one DICOM folder. */
function showSeries({ described }: { described: any[] }, folder: string, names: string[]) {
  const address = folder.includes(':') ? folder : `file://${folder}`
  names.forEach((name, i) =>
    Object.assign(described[i], {
      uri: `${address}/1.dcm`,
      isSeries: true,
      isWholeFolder: i === 0,
      volumes: [{ name, dims: [] }],
    }),
  )
}

const textOf = (result: any): string => result.content.map((c: any) => c.text).join('\n')

describe('who may connect', () => {
  it('answers a client that holds the token', async () => {
    const url = await start()
    expect(await statusOf(url, { authorization: `Bearer ${TOKEN}` })).toBe(200)
  })

  it.each([
    ['no token', {}, 401],
    ['another token', { authorization: `Bearer ${'b'.repeat(64)}` }, 401],
    ['a web page', { authorization: `Bearer ${TOKEN}`, origin: 'http://localhost:3000' }, 403],
    ['a sandboxed page', { authorization: `Bearer ${TOKEN}`, origin: 'null' }, 403],
    ['a rebound host name', { authorization: `Bearer ${TOKEN}`, host: 'evil.example:4243' }, 403],
  ])('refuses %s', async (_name, headers, status) => {
    expect(await statusOf(await start(), headers as Record<string, string>)).toBe(status)
  })

  it('refuses a preflight, so no page can send the token header', async () => {
    const headers = { origin: 'https://evil.example', 'access-control-request-method': 'POST' }
    expect(await statusOf(await start(), headers, 'OPTIONS')).toBe(403)
  })

  it('fails on a port in use instead of taking another', async () => {
    const port = Number(new URL(await start()).port)
    const options = { editor, port, token: TOKEN, version: '1.0.0', isWanted: () => true }
    await expect(startMcpServer(options)).rejects.toMatchObject({ code: 'EADDRINUSE' })
    server?.dispose()
    const viewer = openPanel(Uri.file('/ws/a.nii'))
    viewer.ready()
    expect(viewer.panel.webview.postMessage).not.toHaveBeenCalled()
  })

  it('leaves the viewers alone when it was turned off while starting', async () => {
    const viewer = openPanel(Uri.file('/ws/a.nii'))
    viewer.ready()
    server = await startMcpServer({
      editor,
      port: 0,
      token: TOKEN,
      version: '1',
      isWanted: () => false,
    })
    expect(viewer.panel.webview.postMessage).not.toHaveBeenCalled()
  })

  it('listens on loopback only', async () => {
    expect(new URL(await start()).hostname).toBe('127.0.0.1')
  })
})

describe('tools', () => {
  const call = async (client: Client, name: string, args = {}) => {
    const result = await client.callTool({ name, arguments: args })
    const text = textOf(result)
    return result.isError ? { error: text } : JSON.parse(text)
  }
  const sceneOf = async (client: Client) => (await call(client, 'list_scenes')).scenes[0].scene
  const named = (name: string, options = {}) => {
    const viewer = openPanel(Uri.file(`/ws/${name}.nii`), options)
    viewer.ready()
    return viewer
  }

  it('offers the scene commands and none that loads an address', async () => {
    const client = await connect(await start())
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'get_view',
      'list_scenes',
      'open_file',
      'read_voxel',
      'screenshot',
      'set_view',
    ])
  })

  it('tells agents that a scene is required', async () => {
    const { tools } = await (await connect(await start())).listTools()
    for (const { name, inputSchema } of tools) {
      const isAboutScene = !['list_scenes', 'open_file'].includes(name)
      expect([name, inputSchema.required?.includes('scene') ?? false]).toEqual([name, isAboutScene])
      if (isAboutScene) {
        expect(inputSchema.properties?.scene).toMatchObject({ type: 'string' })
        expect(inputSchema.properties?.scene).not.toHaveProperty('default')
      }
    }
  })

  it('relays a call to the scene it names, in whichever viewer', async () => {
    const [a, b] = [named('a'), named('b', { active: false, scenes: 2 })]
    const client = await connect(await start())
    const { scenes } = await call(client, 'list_scenes')
    expect(scenes.map(({ file, isActive }: any) => [file, isActive])).toEqual([
      ['/ws/a.nii', true],
      ['/ws/b.nii', false],
      ['/ws/b.nii', false],
    ])
    const { scene } = scenes[2]
    expect(await call(client, 'read_voxel', { scene, vox: [1, 2, 3] })).toMatchObject({ scene })
    const answer = { scene, file: '/ws/b.nii', ...VIEW }
    expect(await call(client, 'set_view', { scene, slice: 'axial' })).toEqual(answer)
    expect(await call(client, 'get_view', { scene })).toEqual(answer)
    expect(a.calls).toEqual([])
    expect(b.calls).toEqual([
      { method: 'readVoxel', args: [{ scene: 'scene-2', at: { vox: [1, 2, 3] } }] },
      { method: 'setView', args: [{ slice: 'axial' }, { scene: 'scene-2' }] },
      { method: 'getView', args: [{ scene: 'scene-2' }] },
    ])
  })

  it('takes a voxel or a point, not both', async () => {
    const viewer = named('a')
    const client = await connect(await start())
    const both = { scene: await sceneOf(client), vox: [0, 0, 0], mm: [0, 0, 0] }
    expect((await call(client, 'read_voxel', both)).error).toContain('not both')
    expect(viewer.calls).toEqual([])
  })

  it('gives a screenshot as an image', async () => {
    const viewer = named('a')
    const client = await connect(await start())
    const answer = viewer.panel.webview.postMessage.getMockImplementation()!
    viewer.panel.webview.postMessage.mockImplementation((message) => {
      const { connection, id, method } = message.body
      if (method !== 'screenshot') return answer(message)
      const result = { data: new Uint8Array([1, 2]), mimeType: 'image/png', width: 4, height: 3 }
      viewer.fromViewer.fire({ type: 'agent', body: { connection, id, result } })
    })
    const scene = await sceneOf(client)
    const { content } = await client.callTool({ name: 'screenshot', arguments: { scene } })
    expect(content).toEqual([
      { type: 'text', text: JSON.stringify({ scene, file: '/ws/a.nii', width: 4, height: 3 }) },
      { type: 'image', data: 'AQI=', mimeType: 'image/png' },
    ])
  })

  it('opens a workspace file and waits for its viewer', async () => {
    workspace.workspaceFolders = [{ uri: new Uri('memfs', '', '/ws') }]
    workspace.fs.stat.mockResolvedValue({ size: 1, type: 1 } as any)
    commands.executeCommand.mockImplementation(async (_command, uri) => {
      setTimeout(openPanel(uri as Uri).ready, 5)
    })
    const client = await connect(await start())
    const { scenes } = await call(client, 'open_file', { path: 'sub/a.nii' })
    expect(scenes).toMatchObject([{ file: expect.stringMatching(/sub.a\.nii$/) }])
    expect(String(commands.executeCommand.mock.calls[0][1])).toBe('memfs:/ws/sub/a.nii')
  })

  it('does not take a compare panel for the viewer of its first file', async () => {
    workspace.workspaceFolders = [{ uri: new Uri('memfs', '', '/ws') }]
    workspace.fs.stat.mockResolvedValue({ size: 1, type: 1 } as any)
    openPanel(new Uri('memfs', '', '/ws/a.nii'), { viewType: 'niivue.compare' }).ready()
    commands.executeCommand.mockImplementation(async (_command, uri) => {
      openPanel(uri as Uri).ready()
    })
    const client = await connect(await start())
    const { scenes } = await call(client, 'open_file', { path: 'a.nii' })
    expect(scenes[0].scene).toMatch(/viewer-\w+-2/)
  })

  it('says why the file could not be read', async () => {
    workspace.workspaceFolders = [{ uri: new Uri('memfs', '', '/ws') }]
    workspace.fs.stat.mockResolvedValue({ size: 1, type: 1 } as any)
    const viewer = openPanel(new Uri('memfs', '', '/ws/a.nii'))
    viewer.described[0].error = 'Not an image'
    viewer.ready()
    const client = await connect(await start())
    expect(await call(client, 'open_file', { path: 'a.nii' })).toEqual({ error: 'Not an image' })
  })

  describe.each(['get_view', 'set_view', 'read_voxel', 'screenshot'])('%s', (tool) => {
    it('asks for a scene and lists them, also when only one is open', async () => {
      const a = named('a')
      const client = await connect(await start())
      for (const args of [{}, { scene: '' }, { scene: null }, { scene: 7 }]) {
        const { error } = await call(client, tool, args)
        expect(error).toMatch(/names no scene.*: viewer-\w+-1\/scene-1 \(\/ws\/a\.nii\)\.$/)
      }
      named('b')
      const { error } = await call(client, tool, { scene: 'viewer-x-1/scene-1' })
      expect(error).toMatch(
        /no scene viewer-x-1\/scene-1.*-1\/scene-1 \(\/ws\/a\.nii\), .*-2\/scene-1 \(\/ws\/b\.nii\)/,
      )
      expect(a.calls).toEqual([])
    })
  })

  describe('while another viewer closes or reloads', () => {
    it.each(['disposed', 'reloaded'])('answers for the scene that is named, %s', async (how) => {
      named('a')
      const b = named('b')
      const client = await connect(await start())
      const { scenes } = await call(client, 'list_scenes')
      const goAway = () => (how === 'disposed' ? b.disposed.fire() : b.ready())
      b.panel.webview.postMessage.mockImplementationOnce(goAway)
      expect(await call(client, 'get_view', { scene: scenes[0].scene })).toMatchObject(VIEW)
      const listed = await call(client, 'list_scenes')
      expect(listed.scenes).toHaveLength(1)
      expect(listed.noImageYet).toEqual(how === 'disposed' ? [] : ['b.nii'])
    })
  })

  it('says at once that the viewer closed between its two answers to a call', async () => {
    const viewer = named('a')
    const client = await connect(await start())
    const scene = await sceneOf(client)
    const answer = viewer.panel.webview.postMessage.getMockImplementation()!
    viewer.panel.webview.postMessage.mockImplementationOnce((message) => {
      answer(message)
      viewer.disposed.fire()
    })
    expect((await call(client, 'get_view', { scene })).error).toBe('/ws/a.nii was closed.')
  })

  it('leaves out a viewer that closes after its answer', async () => {
    const [a, b] = [named('a'), named('b')]
    const client = await connect(await start())
    const answer = a.panel.webview.postMessage.getMockImplementation()!
    a.panel.webview.postMessage.mockImplementation((message) => {
      setTimeout(() => {
        b.disposed.fire()
        answer(message)
      }, 5)
    })
    const { scenes } = await call(client, 'list_scenes')
    expect(scenes.map(({ file }: any) => file)).toEqual(['/ws/a.nii'])
  })

  it('names the tabs where an image still loads', async () => {
    named('a')
    named('b', { scenes: 0 }).state.loading = 1
    const { scenes, loading } = await call(await connect(await start()), 'list_scenes')
    expect(scenes).toHaveLength(1)
    expect(loading).toEqual(['b.nii'])
  })

  it('names the tabs without an image, not started or emptied, but not as loading', async () => {
    const viewer = named('a', { scenes: 0 })
    const client = await connect(await start())
    const empty = { scenes: [], loading: [], noImageYet: ['a.nii'] }
    expect(await call(client, 'list_scenes')).toEqual(empty)
    expect((await call(client, 'get_view')).error).toContain('No image yet: a.nii')
    viewer.described.push({ scene: 'scene-1', volumes: [], meshes: [], uri: 'a.nii' })
    expect((await call(client, 'list_scenes')).noImageYet).toEqual([])
    viewer.described.pop()
    expect(await call(client, 'list_scenes')).toEqual(empty)
  })

  it('says that a file may still be loading when it takes too long', async () => {
    workspace.workspaceFolders = [{ uri: new Uri('memfs', '', '/ws') }]
    workspace.fs.stat.mockResolvedValue({ size: 1, type: 1 } as any)
    commands.executeCommand.mockImplementation(async (_command, uri) => {
      const viewer = openPanel(uri as Uri, { scenes: 0 })
      viewer.panel.webview.postMessage.mockImplementation(() => undefined)
      viewer.ready()
    })
    const client = await connect(await start())
    const { setTimeout } = globalThis
    const spy = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(((run: () => void, ms?: number) =>
        setTimeout(run, ms === 60_000 ? 1 : ms)) as typeof setTimeout)
    const answer = await client
      .callTool({ name: 'open_file', arguments: { path: 'a.nii' } }, undefined, { timeout: 5_000 })
      .finally(() => spy.mockRestore())
    const error = textOf(answer)
    expect(error).toContain('may still be loading. Look again with list_scenes.')
    expect(error).not.toMatch(/close/i)
  })

  describe('open_file with a DICOM folder', () => {
    const dicom = Object.assign(new Uint8Array(140), { 128: 0x44, 129: 0x49, 130: 0x43, 131: 0x4d })
    beforeEach(() => {
      workspace.workspaceFolders = [{ uri: new Uri('memfs', '', '/ws') }]
      workspace.fs.stat.mockResolvedValue({ size: 1, type: 2 } as any)
      workspace.fs.readDirectory.mockResolvedValue([
        ['sub.dcm', 2],
        ['2.dcm', 1],
        ['1.dcm', 1],
        ['README', 1],
        ['0.dcm', 1],
      ])
      workspace.fs.readFile.mockImplementation(async (uri: Uri) =>
        /[12]\.dcm$/.test(uri.path) ? dicom : new Uint8Array(140),
      )
    })

    it.each(['dcm', 'dcm/'])('opens its first DICOM file, %s', async (path) => {
      commands.executeCommand.mockImplementation(async (_command, uri) => {
        const viewer = openPanel(uri as Uri)
        showSeries(viewer, 'memfs:/ws/dcm', ['T1'])
        viewer.ready()
      })
      const client = await connect(await start())
      const { scenes } = await call(client, 'open_file', { path })
      expect(scenes).toMatchObject([{ series: 'T1', folder: 'dcm' }])
      expect(String(commands.executeCommand.mock.calls[0][1])).toBe('memfs:/ws/dcm/1.dcm')
      await call(client, 'open_file', { path: scenes[0].folder })
      expect(commands.executeCommand).toHaveBeenCalledTimes(1)
    })

    it('takes back the workspace folder itself', async () => {
      const viewer = openPanel(new Uri('memfs', '', '/ws/1.dcm'))
      showSeries(viewer, 'memfs:/ws', ['T1'])
      viewer.ready()
      const client = await connect(await start())
      const [{ scene, folder }] = (await call(client, 'list_scenes')).scenes
      expect((await call(client, 'open_file', { path: folder })).scenes[0].scene).toBe(scene)
    })

    it('shows the viewer that has it already, whatever that was opened for', async () => {
      const viewer = openPanel(new Uri('memfs', '', '/ws/other.nii'), {
        viewType: 'niivue.webview',
      })
      showSeries(viewer, 'memfs:/ws/dcm', ['T1'])
      viewer.ready()
      const client = await connect(await start())
      expect((await call(client, 'open_file', { path: 'dcm' })).scenes).toHaveLength(1)
      expect(viewer.panel.reveal).toHaveBeenCalled()
      expect(commands.executeCommand).not.toHaveBeenCalled()
    })

    /** Opens /ws/dcm while `tab` is open, which must stay out of it, and answers for the new tab. */
    async function openBeside(tab: ReturnType<typeof openPanel>) {
      tab.ready()
      commands.executeCommand.mockImplementation(async (_command, uri) => {
        const viewer = openPanel(uri as Uri)
        showSeries(viewer, 'memfs:/ws/dcm', ['new'])
        viewer.ready()
      })
      const { scenes } = await call(await connect(await start()), 'open_file', { path: 'dcm' })
      expect(tab.panel.reveal).not.toHaveBeenCalled()
      expect(scenes).toMatchObject([{ series: 'new', folder: 'dcm' }])
    }

    it.each([
      ['a comparison of one of its files', '/ws/dcm/2.dcm', 'niivue.compare', 1],
      // As after a reload that lost the image.
      ['nothing any more', '/ws/dcm', 'niivue.webview', 0],
    ])('opens a new tab beside one that loads %s', async (_, opened, viewType, loading) => {
      const tab = openPanel(new Uri('memfs', '', opened), { viewType, scenes: 0 })
      tab.state.loading = loading
      await openBeside(tab)
    })

    it('opens a new tab beside one that has only a part of the folder yet', async () => {
      const tab = openPanel(new Uri('memfs', '', '/ws/dcm'), { viewType: 'niivue.webview' })
      showSeries(tab, 'memfs:/ws/dcm', ['T1'])
      tab.state.loading = 1
      await openBeside(tab)
    })

    it('opens a new tab beside one whose folder failed to load', async () => {
      const tab = openPanel(new Uri('memfs', '', '/ws/dcm'), { viewType: 'niivue.webview' })
      showSeries(tab, 'memfs:/ws/dcm', ['T1'])
      tab.described[0].error = 'No DICOM volume could be decoded'
      await openBeside(tab)
    })

    it('takes an absolute path that is not in its shortest form', async () => {
      workspace.workspaceFolders = ['/ws', '/data'].map((path) => ({ uri: Uri.file(path) }))
      const inside = vi.spyOn(NiiVueEditorProvider, 'isInsideRoots').mockResolvedValue(true)
      const viewer = openPanel(Uri.file('/ws/dcm/1.dcm'))
      showSeries(viewer, '/ws/dcm', ['T1'])
      viewer.ready()
      const { scenes } = await call(await connect(await start()), 'open_file', {
        path: '/ws/sub/../dcm',
      }).finally(() => inside.mockRestore())
      expect(scenes).toMatchObject([{ series: 'T1', folder: '/ws/dcm' }])
      expect(viewer.panel.reveal).toHaveBeenCalled()
    })

    it('does not take a viewer with one compared file for that of the folder', async () => {
      const tab = openPanel(new Uri('memfs', '', '/ws/dcm/2.dcm'), { viewType: 'niivue.compare' })
      Object.assign(tab.described[0], { isSeries: true })
      await openBeside(tab)
    })

    it('says so when the folder is too large to load as a whole', async () => {
      workspace.fs.stat.mockImplementation(
        async (uri: Uri) => ({ size: 2 ** 30, type: uri.path === '/ws/dcm' ? 2 : 1 }) as any,
      )
      const { error } = await call(await connect(await start()), 'open_file', { path: 'dcm' })
      expect(error).toContain('dcm cannot be opened: the folder holds 4.0 GB of files, more than')
      expect(commands.executeCommand).not.toHaveBeenCalled()
    })

    it('fails when the viewer shows other images than the whole folder', async () => {
      commands.executeCommand.mockImplementation(async (_command, uri) => {
        openPanel(uri as Uri).ready()
      })
      const { error } = await call(await connect(await start()), 'open_file', { path: 'dcm' })
      expect(error).toContain('dcm did not load as a whole. Close the tab 1.dcm')
    })

    it('leaves out a file that cannot be read', async () => {
      const read = workspace.fs.readFile.getMockImplementation()!
      workspace.fs.readFile.mockImplementation(async (uri: Uri) => {
        if (uri.path.endsWith('/1.dcm')) throw new Error('locked')
        return read(uri)
      })
      await openBeside(openPanel(new Uri('memfs', '', '/ws/a.nii')))
      expect(String(commands.executeCommand.mock.calls[0][1])).toBe('memfs:/ws/dcm/2.dcm')
    })

    it('says so when no file of the folder is recognized as DICOM', async () => {
      workspace.fs.readDirectory.mockResolvedValue([['README', 1]])
      const { error } = await call(await connect(await start()), 'open_file', { path: 'dcm' })
      expect(error).toContain('No file of the folder dcm can be read and recognized as DICOM')
      expect(commands.executeCommand).not.toHaveBeenCalled()
    })
  })

  describe('the file of a scene', () => {
    const filesOf = async (...addresses: string[]) => {
      const viewer = named('a', { scenes: addresses.length })
      addresses.forEach((uri, i) => (viewer.described[i].uri = uri))
      const { scenes } = await call(await connect(await start()), 'list_scenes')
      return scenes.map(({ file }: any) => file)
    }

    it('is its own, not the one the tab was opened for', async () => {
      workspace.workspaceFolders = [{ uri: Uri.file('/ws') }]
      const host = 'https://file+.vscode-resource.vscode-cdn.net'
      expect(
        await filesOf(`${host}/ws/baseline/T1.nii`, 'file:///ws/followup/T1.nii', 'dropped.nii'),
      ).toEqual(['baseline/T1.nii', 'followup/T1.nii', undefined])
    })

    it('is the volume name in an answer when the host does not know it', async () => {
      const viewer = named('a')
      Object.assign(viewer.described[0], { uri: 'x', volumes: [{ name: 'dropped.nii', dims: [] }] })
      const client = await connect(await start())
      const scene = await sceneOf(client)
      const image = { scene, name: 'dropped.nii' }
      expect(await call(client, 'get_view', { scene })).toEqual({ ...image, ...VIEW })
      expect(await call(client, 'read_voxel', { scene })).toEqual({ ...image, values: [] })
    })

    it('is not given for an open tab that shows another image by now', async () => {
      workspace.workspaceFolders = [{ uri: new Uri('memfs', '', '/ws') }]
      workspace.fs.stat.mockResolvedValue({ size: 1, type: 1 } as any)
      const viewer = openPanel(new Uri('memfs', '', '/ws/a.nii'))
      Object.assign(viewer.described[0], { uri: '', volumes: [{ name: 'b.nii', dims: [] }] })
      viewer.ready()
      const client = await connect(await start())
      const { error } = await call(client, 'open_file', { path: 'a.nii' })
      expect(error).toContain('a.nii no longer shows a.nii')
    })

    it('is missing for a DICOM image, which has its series and folder instead', async () => {
      const viewer = openPanel(Uri.file('/ws/dcm/series2-1.dcm'), { scenes: 2 })
      showSeries(viewer, '/ws/dcm', ['T1', 'T1'])
      viewer.ready()
      const client = await connect(await start())
      const { scenes } = await call(client, 'list_scenes')
      expect(new Set(scenes.map(({ scene }: any) => scene)).size).toBe(2)
      for (const { scene, file, series, folder } of scenes) {
        const image = { series: 'T1', folder: '/ws/dcm' }
        expect({ file, series, folder }).toEqual(image)
        expect(await call(client, 'get_view', { scene })).toEqual({ scene, ...image, ...VIEW })
        expect(await call(client, 'read_voxel', { scene })).toEqual({ scene, ...image, values: [] })
      }
      expect((await call(client, 'get_view')).error).toContain('(T1 in /ws/dcm)')
    })

    it('is missing for one compared DICOM file, too', async () => {
      const viewer = openPanel(Uri.file('/ws/dcm/1.dcm'), { viewType: 'niivue.compare' })
      viewer.ready()
      const { scenes } = await call(await connect(await start()), 'list_scenes')
      expect(scenes[0]).toMatchObject({ folder: '/ws/dcm' })
      expect(scenes[0]).not.toHaveProperty('file')
    })

    it('is the folder itself for one that failed to open', async () => {
      const tab = openPanel(new Uri('memfs', '', '/ws/dcm'), { viewType: 'niivue.webview' })
      workspace.fs.readDirectory.mockRejectedValue(new Error('gone'))
      const post = vi.fn()
      await NiiVueEditorProvider.openDcmFolder(Uri.file('/ws/dcm'), {
        webview: { postMessage: post },
      } as any)
      const { seriesOf, loadError } = post.mock.calls[0][0].body
      Object.assign(tab.described[0], { uri: seriesOf, isSeries: true, error: loadError })
      tab.ready()
      const { scenes } = await call(await connect(await start()), 'list_scenes')
      expect(scenes).toMatchObject([{ folder: '/ws/dcm', error: expect.any(String) }])
    })

    it('has no query, which can hold a key', async () => {
      expect(await filesOf('https://host/a.nii?key=1')).toEqual(['https://host/a.nii'])
    })

    it('opens the same file again with several workspace folders', async () => {
      const roots = ['/data/baseline', '/data/followup']
      workspace.workspaceFolders = roots.map((path) => ({ uri: Uri.file(path) }))
      expect(await filesOf('file:///data/baseline/T1.nii')).toEqual(['/data/baseline/T1.nii'])
    })
  })

  it('refuses a scene of an earlier run', async () => {
    named('a')
    const list = async () => {
      const client = await connect(await start())
      return { client, scene: (await call(client, 'list_scenes')).scenes[0].scene }
    }
    const { scene } = await list()
    server?.dispose()
    const { client } = await list()
    expect((await call(client, 'get_view', { scene })).error).toContain(`no scene ${scene}`)
  })

  it('fails a call that a reload cuts off, and names the scenes anew', async () => {
    const viewer = named('a')
    const client = await connect(await start())
    const { scene } = (await call(client, 'list_scenes')).scenes[0]
    viewer.panel.webview.postMessage.mockImplementationOnce(() => viewer.ready())
    expect((await call(client, 'get_view', { scene })).error).toContain('reloaded')
    expect((await call(client, 'get_view', { scene })).error).toContain(`no scene ${scene}`)
    expect(await call(client, 'get_view', { scene: await sceneOf(client) })).toMatchObject(VIEW)
  })

  it('ignores a late answer to an earlier server', async () => {
    const viewer = named('a')
    const client = await connect(await start())
    const { postMessage } = viewer.panel.webview
    const answer = postMessage.getMockImplementation()!
    postMessage.mockImplementation((message) => {
      const stale = { ...message.body, connection: 'earlier', result: { scenes: [], loading: 0 } }
      viewer.fromViewer.fire({ type: 'agent', body: stale })
      answer(message)
    })
    expect((await call(client, 'list_scenes')).scenes).toHaveLength(1)
  })

  it('opens nothing once it is turned off', async () => {
    workspace.workspaceFolders = [{ uri: new Uri('memfs', '', '/ws') }]
    workspace.fs.stat.mockImplementation(async () => {
      server?.dispose()
      return { size: 1, type: 1 } as any
    })
    const client = await connect(await start())
    await client
      .callTool({ name: 'open_file', arguments: { path: 'a.nii' } })
      .catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(commands.executeCommand).not.toHaveBeenCalled()
  })

  it('says so when no viewer is open', async () => {
    const client = await connect(await start())
    expect((await call(client, 'get_view')).error).toContain('open_file')
  })
})

describe('workspaceFile', () => {
  let root: string
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'niivue-mcp-')))
    await mkdir(join(root, 'ws'))
    await mkdir(join(root, 'ws-other'))
    for (const file of ['ws/in.nii', 'out.nii', 'ws-other/near.nii']) {
      await writeFile(join(root, file), 'x')
    }
    workspace.workspaceFolders = [{ uri: Uri.file(join(root, 'ws')) }]
    workspace.fs.stat.mockResolvedValue({ size: 1, type: 1 } as any)
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it.each(['..', '../ws-other', 'link', '//server/share'])(
    'refuses a folder outside the workspace, %s',
    async (path) => {
      await symlink(join(root, 'ws-other'), join(root, 'ws/link'), 'junction')
      workspace.fs.stat.mockResolvedValue({ size: 1, type: 2 } as any)
      await expect(workspaceFile(path)).rejects.toThrow('is not a file or folder in the workspace')
      expect(workspace.fs.readDirectory).not.toHaveBeenCalled()
    },
  )

  it.skipIf(process.platform === 'win32')(
    'finds a file by relative and absolute path',
    async () => {
      expect((await workspaceUri('in.nii')).path).toBe(join(root, 'ws/in.nii'))
      expect((await workspaceUri(join(root, 'ws/in.nii'))).path).toBe(join(root, 'ws/in.nii'))
    },
  )

  it.each(['../out.nii', '../ws-other/near.nii', '//server/share/a.nii'])(
    'refuses %s without touching it',
    async (path) => {
      await expect(workspaceFile(path)).rejects.toThrow('is not a file or folder in the workspace')
      expect(workspace.fs.stat).not.toHaveBeenCalled()
    },
  )

  it.skipIf(process.platform === 'win32')('refuses a link that leads out', async () => {
    await symlink(join(root, 'out.nii'), join(root, 'ws/link.nii'))
    await expect(workspaceFile('link.nii')).rejects.toThrow(
      'is not a file or folder in the workspace',
    )
  })

  it.runIf(process.platform === 'win32').each(['/C:', '/c:'])(
    'takes either case of a drive letter and keeps that of the folder, %s',
    async (drive) => {
      const folder = root.slice(2).replace(/\\/g, '/')
      workspace.workspaceFolders = [{ uri: Uri.file(`${drive}${folder}/ws`) }]
      vi.spyOn(NiiVueEditorProvider as any, 'resolveLinks').mockResolvedValue(null)
      vi.spyOn(Uri, 'file').mockImplementation(
        (path) => new Uri('file', '', `/${path.replace(/\\/g, '/')}`),
      )
      for (const letter of ['C:', 'c:']) {
        const uri = await workspaceUri(`${letter}${folder}/ws/in.nii`)
        expect(uri.path).toBe(`${drive}${folder}/ws/in.nii`)
      }
      vi.restoreAllMocks()
    },
  )

  it.each(['.env', 'scene.nvd', 'scene.nvd.json'])(
    'refuses %s, which is no image or can link files elsewhere',
    async (path) => {
      workspace.workspaceFolders = [{ uri: new Uri('memfs', '', '/ws') }]
      await expect(workspaceFile(path)).rejects.toThrow('is not a format the viewer opens')
    },
  )

  describe('files that bring others of their folder', () => {
    let inside: ReturnType<typeof vi.spyOn>
    beforeEach(() => {
      workspace.workspaceFolders = [{ uri: new Uri('memfs', '', '/ws') }]
      inside = vi.spyOn(editor, 'isInsideRoots')
      inside.mockImplementation(async (uri: any) => !uri.path.endsWith('/other'))
    })
    afterEach(() => inside.mockRestore())

    it('refuses a DICOM file next to a linked file outside', async () => {
      workspace.fs.readDirectory.mockResolvedValue([['other', 1 | 64]])
      await expect(workspaceFile('slice.dcm')).rejects.toThrow('leads out of the workspace')
      workspace.fs.readDirectory.mockResolvedValue([['other', 2 | 64]])
      expect((await workspaceUri('slice.dcm')).path).toBe('/ws/slice.dcm')
    })

    it('refuses a DICOM folder with a linked file outside', async () => {
      workspace.fs.stat.mockResolvedValue({ size: 1, type: 2 } as any)
      workspace.fs.readDirectory.mockResolvedValue([['other', 1 | 64]])
      await expect(workspaceFile('dcm')).rejects.toThrow('leads out of the workspace')
      workspace.fs.readDirectory.mockResolvedValue([['1.dcm', 1]])
      expect(await workspaceFile('dcm')).toMatchObject({ uri: { path: '/ws/dcm' }, isFolder: true })
    })

    it('refuses a DICOM file whose folder cannot be checked', async () => {
      workspace.fs.readDirectory.mockRejectedValue(new Error('no permission'))
      await expect(workspaceFile('slice.dcm')).rejects.toThrow('no permission')
    })

    it.each([
      ['scan.mhd', 'ElementDataFile = '],
      ['scan.nhdr', 'data file: '],
    ])('checks only the data file that %s names', async (path, field) => {
      const header = (file: string) => new TextEncoder().encode(`${field}${file}\n`)
      workspace.fs.readFile.mockResolvedValue(header('scan.raw'))
      expect((await workspaceUri(path)).path).toBe(`/ws/${path}`)
      expect(workspace.fs.readDirectory).not.toHaveBeenCalled()
      workspace.fs.readFile.mockResolvedValue(header('other'))
      await expect(workspaceFile(path)).rejects.toThrow('missing or outside the workspace')
    })
  })

  it('asks which file is meant when several folders have it', async () => {
    workspace.workspaceFolders = ['/a', '/b'].map((path) => ({ uri: new Uri('memfs', '', path) }))
    await expect(workspaceFile('in.nii')).rejects.toThrow('/a/in.nii, /b/in.nii')
    workspace.fs.stat.mockImplementation(async (uri) => {
      if (uri.path.startsWith('/a')) throw new Error('missing')
      return { size: 1, type: 1 } as any
    })
    expect((await workspaceUri('in.nii')).path).toBe('/b/in.nii')
  })

  it('refuses everything without a workspace', async () => {
    workspace.workspaceFolders = undefined
    await expect(workspaceFile(join(root, 'out.nii'))).rejects.toThrow()
  })
})

describe('registerMcp', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
  const taken = Object.assign(new Error('taken'), { code: 'EADDRINUSE' })
  const running = { url: 'http://127.0.0.1/mcp', dispose() {} }
  let secrets: Map<string, string>
  let state: Map<string, unknown>
  let start: ReturnType<typeof vi.spyOn>
  const startedWith = () => start.mock.calls.map(([options]: any) => options)

  beforeEach(() => {
    secrets = new Map()
    state = new Map()
    workspace.workspaceFolders = [{ uri: Uri.file('/ws') }]
    let draws = 0
    vi.spyOn(Math, 'random').mockImplementation(() => (draws++ % 100) / 100)
    start = vi.spyOn(mcpServer, 'startMcpServer').mockResolvedValue(running)
  })
  afterEach(() => vi.restoreAllMocks())

  function register({ isEnabled = () => true, workspaceId = 'a', onReadToken = () => {} } = {}) {
    workspace.getConfiguration.mockImplementation(() => ({ get: isEnabled }))
    registerMcp({
      subscriptions: [],
      storageUri: Uri.file(`/storage/${workspaceId}`),
      secrets: {
        get: async (key: string) => {
          onReadToken()
          return secrets.get(key)
        },
        store: async (key: string, value: string) => void secrets.set(key, value),
      },
      workspaceState: {
        get: (key: string) => state.get(key),
        update: async (key: string, value: unknown) => void state.set(key, value),
      },
      extension: { packageJSON: { version: '1.0.0' } },
    } as any)
    return settle()
  }

  it('starts nothing and makes no token while the setting is off', async () => {
    await register({ isEnabled: () => false })
    expect(start).not.toHaveBeenCalled()
    expect(secrets.size).toBe(0)
  })

  it('starts nothing in a window without a folder', async () => {
    workspace.workspaceFolders = undefined
    await register()
    expect(start).not.toHaveBeenCalled()
  })

  it('does not start when it is turned off while the token is read', async () => {
    let enabled = true
    await register({ isEnabled: () => enabled, onReadToken: () => (enabled = false) })
    expect(start).not.toHaveBeenCalled()
  })

  it('keeps its token and port over restarts', async () => {
    await register()
    await register()
    const [first, second] = startedWith()
    expect(first.token).toMatch(/^[0-9a-f]{64}$/)
    expect(second).toMatchObject({ token: first.token, port: first.port })
    expect(window.showWarningMessage).not.toHaveBeenCalled()
  })

  it('gives each workspace its own token, which the server of another refuses', async () => {
    await register({ workspaceId: 'a' })
    await register({ workspaceId: 'b' })
    const [a, b] = startedWith()
    expect(b.token).not.toBe(a.token)
    start.mockRestore()
    server = await startMcpServer({ ...b, port: 0 })
    expect(await statusOf(server.url, { authorization: `Bearer ${a.token}` })).toBe(401)
    expect(await statusOf(server.url, { authorization: `Bearer ${b.token}` })).toBe(200)
  })

  it('moves from a taken port, keeps the new one and says so', async () => {
    await register()
    start.mockRejectedValueOnce(taken)
    await register()
    const [first, , moved] = startedWith()
    expect(moved.port).not.toBe(first.port)
    expect([...state.values()]).toEqual([moved.port])
    expect(window.showWarningMessage.mock.calls[0][0]).toContain(`moved to ${moved.port}`)
  })

  it('gives up with a warning when it finds no port', async () => {
    start.mockRejectedValue(taken)
    await register()
    expect(start).toHaveBeenCalledTimes(10)
    expect(window.showWarningMessage.mock.calls[0][0]).toContain('did not start')
  })

  it('copies a command with the address and token of the running server', async () => {
    await register()
    const copy = commands.registerCommand.mock.calls.find(([id]) => id === 'niivue.copyMcpCommand')!
    await copy[1]()
    const [command] = env.clipboard.writeText.mock.calls[0]
    expect(command).toContain(running.url)
    expect(command).toContain(`Bearer ${[...secrets.values()][0]}`)
  })

  it('copies nothing when it is turned off while the token is read', async () => {
    let enabled = true
    let onReadToken = () => {}
    await register({ isEnabled: () => enabled, onReadToken: () => onReadToken() })
    onReadToken = () => {
      enabled = false
      const [changed] = workspace.onDidChangeConfiguration.mock.calls.at(-1)!
      changed({ affectsConfiguration: () => true } as any)
    }
    const copy = commands.registerCommand.mock.calls.find(([id]) => id === 'niivue.copyMcpCommand')!
    await copy[1]()
    expect(env.clipboard.writeText).not.toHaveBeenCalled()
    expect(window.showWarningMessage.mock.calls[0][0]).toContain('is not running')
  })
})
