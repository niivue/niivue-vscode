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
import { startMcpServer, workspaceFile, type RunningMcpServer } from '../src/mcpServer'
import { __resetMock, commands, EventEmitter, Uri, workspace } from './vscode-mock'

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
  server = await startMcpServer({ port: 0, token: TOKEN, version: '1.0.0', isWanted: () => true })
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
    const options = { port, token: TOKEN, version: '1.0.0', isWanted: () => true }
    await expect(startMcpServer(options)).rejects.toMatchObject({ code: 'EADDRINUSE' })
    server?.dispose()
    const viewer = openPanel(Uri.file('/ws/a.nii'))
    viewer.ready()
    expect(viewer.panel.webview.postMessage).not.toHaveBeenCalled()
  })

  it('leaves the viewers alone when it was turned off while starting', async () => {
    const viewer = openPanel(Uri.file('/ws/a.nii'))
    viewer.ready()
    server = await startMcpServer({ port: 0, token: TOKEN, version: '1', isWanted: () => false })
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

  it('relays a call to the viewer used last and follows the person to another', async () => {
    const a = openPanel(Uri.file('/ws/a.nii'))
    a.ready()
    const client = await connect(await start())
    const b = openPanel(Uri.file('/ws/b.nii'))
    b.ready()
    const read = () => client.callTool({ name: 'read_voxel', arguments: { vox: [1, 2, 3] } })
    expect(textOf(await read())).toContain('"vox"')
    const sent = (viewer: typeof a) =>
      viewer.panel.webview.postMessage.mock.calls.filter(([m]) =>
        m.body.text?.includes('read_voxel'),
      )
    expect([sent(a).length, sent(b).length]).toEqual([0, 1])
    a.viewState.fire(undefined)
    await read()
    expect([sent(a).length, sent(b).length]).toEqual([1, 1])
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
    expect(textOf(result)).toContain('viewer-2')
  })

  it('goes back to the viewer used before once the last one is closed', async () => {
    const [a, b, c, d] = 'abcd'.split('').map((name) => openPanel(Uri.file(`/ws/${name}.nii`)))
    const client = await connect(await start())
    for (const viewer of [a, b, c, d]) viewer.ready()
    for (const viewer of [b, a, d]) viewer.viewState.fire(undefined)
    const target = async () => {
      const result = await client.callTool({ name: 'where_am_i', arguments: {} })
      return /viewer-\d/.exec(textOf(result))?.[0]
    }
    c.disposed.fire()
    expect(await target()).toBe('viewer-4')
    d.disposed.fire()
    expect(await target()).toBe('viewer-1')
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

  it.each(['slice.dcm', 'scan.mhd', 'scan.nhdr'])(
    'refuses %s next to a link that leads out, which it could bring along',
    async (path) => {
      workspace.workspaceFolders = [{ uri: new Uri('memfs', '', '/ws') }]
      workspace.fs.readDirectory.mockResolvedValue([['other', 1 | 64]])
      const inside = vi.spyOn(NiiVueEditorProvider, 'isInsideRoots')
      inside.mockImplementation(async (uri) => !uri.path.endsWith('/other'))
      await expect(workspaceFile(path)).rejects.toThrow('leads out of the workspace')
      workspace.fs.readDirectory.mockResolvedValue([['other', 2 | 64]])
      expect((await workspaceFile(path)).path).toBe(`/ws/${path}`)
      inside.mockRestore()
    },
  )

  it('refuses everything without a workspace', async () => {
    workspace.workspaceFolders = undefined
    await expect(workspaceFile(join(root, 'out.nii'))).rejects.toThrow()
  })
})

describe('registerMcp', () => {
  function register(isEnabled: () => boolean, readToken = vi.fn(async () => TOKEN)) {
    workspace.getConfiguration.mockImplementation(() => ({
      get: (key: string, fallback: unknown) => (key === 'enabled' ? isEnabled() : fallback),
    }))
    const start = vi.spyOn(mcpServer, 'startMcpServer').mockResolvedValue({ url: '', dispose() {} })
    registerMcp({
      subscriptions: [],
      secrets: { get: readToken },
      extension: { packageJSON: { version: '1.0.0' } },
    } as any)
    return { start, readToken }
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
  afterEach(() => vi.restoreAllMocks())

  it('starts nothing and makes no token while the setting is off', async () => {
    const { start, readToken } = register(() => false)
    await settle()
    expect(start).not.toHaveBeenCalled()
    expect(readToken).not.toHaveBeenCalled()
  })

  it('starts the server while it is on', async () => {
    const { start } = register(() => true)
    await settle()
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ port: 4243, token: TOKEN, version: '1.0.0' }),
    )
  })

  it('does not start when it is turned off while the token is read', async () => {
    let enabled = true
    const { start } = register(
      () => enabled,
      vi.fn(async () => {
        enabled = false
        return TOKEN
      }),
    )
    await settle()
    expect(start).not.toHaveBeenCalled()
  })
})
