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

/** A panel whose viewer answers every request with its method and parameters. */
function openPanel(uri: Uri, { active = true, viewType = 'niiVue.default' } = {}) {
  const fromViewer = new EventEmitter<unknown>()
  const viewState = new EventEmitter<unknown>()
  const disposed = new EventEmitter<void>()
  const panel = {
    active,
    viewType,
    title: 'panel',
    onDidChangeViewState: viewState.event,
    onDidDispose: disposed.event,
    webview: {
      onDidReceiveMessage: fromViewer.event,
      postMessage: vi.fn(({ body }: any) => {
        const message = body.hello ? body : JSON.parse(body.text)
        if (message.welcome) return
        const answer = message.hello
          ? { hello: { ...message.hello, state: { volume: null, crosshair: null, plane: null } } }
          : { id: message.id, result: { method: message.method, params: message.params } }
        const reply = { connection: body.connection, text: JSON.stringify(answer) }
        fromViewer.fire({ type: 'agent', body: reply })
      }),
    },
  }
  const ready = () => {
    NiiVueEditorProvider.readyPanels.set(panel as any, uri as any)
    ;(NiiVueEditorProvider as any).panelReady.fire(panel)
  }
  return { panel, ready, viewState, disposed, fromViewer }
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
  it('offers the pilot tools and none that loads an address', async () => {
    const client = await connect(await start())
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'describe_volume',
      'list_tabs',
      'open_file',
      'read_voxel',
      'screenshot',
      'set_view',
      'where_am_i',
    ])
  })

  it('relays a call to the viewer and tile it names', async () => {
    const [a, b] = ['a', 'b'].map((name) => openPanel(Uri.file(`/ws/${name}.nii`)))
    const client = await connect(await start())
    a.ready()
    b.ready()
    const { tabs } = JSON.parse(textOf(await client.callTool({ name: 'list_tabs', arguments: {} })))
    const requests = (viewer: typeof a) =>
      viewer.panel.webview.postMessage.mock.calls
        .filter(([{ body }]) => body.text?.includes('"method"'))
        .map(([{ body }]) => JSON.parse(body.text))
    for (const name of ['read_voxel', 'where_am_i']) {
      await client.callTool({ name, arguments: { tab: tabs[1].id, tile: 2 } })
    }
    expect(requests(a)).toEqual([])
    expect(requests(b)).toMatchObject([
      { method: 'read_voxel', params: { tile: 2 } },
      { method: 'where_am_i', params: { tile: 2 } },
    ])
  })

  it('opens a workspace file and waits for its viewer', async () => {
    workspace.workspaceFolders = [{ uri: new Uri('memfs', '', '/ws') }]
    workspace.fs.stat.mockResolvedValue({ size: 1, type: 1 } as any)
    commands.executeCommand.mockImplementation(async (_command, uri) => {
      setTimeout(openPanel(uri as Uri).ready, 5)
    })
    const client = await connect(await start())
    const result = await client.callTool({ name: 'open_file', arguments: { path: 'sub/a.nii' } })
    expect(textOf(result)).toContain('wait_until_loaded')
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
    const result = await client.callTool({ name: 'open_file', arguments: { path: 'a.nii' } })
    expect(textOf(result)).toMatch(/viewer-\w+-2/)
  })

  describe('without a tab', () => {
    const named = (name: string) => {
      const viewer = openPanel(Uri.file(`/ws/${name}.nii`))
      viewer.ready()
      return viewer
    }
    async function target(client: Client) {
      const result = await client.callTool({ name: 'where_am_i', arguments: {} })
      return result.isError ? textOf(result) : /viewer-\w+-(\d)/.exec(textOf(result))?.[1]
    }

    it('asks the only viewer, and lists them rather than guess when there are several', async () => {
      const a = named('a')
      const client = await connect(await start())
      expect(await target(client)).toBe('1')
      named('b')
      expect(await target(client)).toMatch(
        /Several .*viewer-\w+-1 \(\/ws\/a.nii\), viewer-\w+-2 \(\/ws\/b.nii\)/,
      )
      a.disposed.fire()
      expect(await target(client)).toBe('2')
    })

    it('refuses the id of an earlier run', async () => {
      named('a')
      const list = async () => {
        const client = await connect(await start())
        const { tabs } = JSON.parse(
          textOf(await client.callTool({ name: 'list_tabs', arguments: {} })),
        )
        return { client, id: tabs[0].id }
      }
      const { id } = await list()
      server?.dispose()
      const { client } = await list()
      const result = await client.callTool({ name: 'where_am_i', arguments: { tab: id } })
      expect(result.isError).toBe(true)
      expect(textOf(result)).toContain(`No open viewer is ${id}`)
    })

    it('waits for a viewer that is reloading, and counts it', async () => {
      const client = await connect(await start())
      const a = named('a')
      const answer = a.panel.webview.postMessage.getMockImplementation()!
      a.panel.webview.postMessage.mockImplementation((message) => {
        setTimeout(() => answer(message), 50)
      })
      a.ready()
      expect(await target(client)).toBe('1')
      a.ready()
      named('b')
      expect(await target(client)).toContain('Several')
    })
  })

  it('ignores a late answer to an earlier server', async () => {
    const viewer = openPanel(Uri.file('/ws/a.nii'))
    viewer.ready()
    const client = await connect(await start())
    const postMessage = viewer.panel.webview.postMessage
    const answer = postMessage.getMockImplementation()!
    postMessage.mockImplementation((message) => {
      const { id } = JSON.parse(message.body.text)
      const text = JSON.stringify({ id, result: { stale: true } })
      viewer.fromViewer.fire({ type: 'agent', body: { connection: 'earlier', text } })
      answer(message)
    })
    const result = await client.callTool({ name: 'where_am_i', arguments: {} })
    expect(textOf(result)).not.toContain('stale')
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
    const result = await client.callTool({ name: 'where_am_i', arguments: {} })
    expect(result.isError).toBe(true)
    expect(textOf(result)).toContain('open_file')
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

  it.skipIf(process.platform === 'win32')(
    'finds a file by relative and absolute path',
    async () => {
      expect((await workspaceFile('in.nii')).path).toBe(join(root, 'ws/in.nii'))
      expect((await workspaceFile(join(root, 'ws/in.nii'))).path).toBe(join(root, 'ws/in.nii'))
    },
  )

  it.each(['../out.nii', '../ws-other/near.nii', '//server/share/a.nii'])(
    'refuses %s without touching it',
    async (path) => {
      await expect(workspaceFile(path)).rejects.toThrow('is not a file in the workspace')
      expect(workspace.fs.stat).not.toHaveBeenCalled()
    },
  )

  it.skipIf(process.platform === 'win32')('refuses a link that leads out', async () => {
    await symlink(join(root, 'out.nii'), join(root, 'ws/link.nii'))
    await expect(workspaceFile('link.nii')).rejects.toThrow('is not a file in the workspace')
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
        const uri = await workspaceFile(`${letter}${folder}/ws/in.nii`)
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
      expect((await workspaceFile('slice.dcm')).path).toBe('/ws/slice.dcm')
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
      expect((await workspaceFile(path)).path).toBe(`/ws/${path}`)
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
    expect((await workspaceFile('in.nii')).path).toBe('/b/in.nii')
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
})
