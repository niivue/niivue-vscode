import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'fs/promises'
import { request } from 'http'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NiiVueEditorProvider } from '../src/editorProvider'
import { registerMcp } from '../src/mcp'
import { startMcpServer, workspaceFile, type RunningMcpServer } from '../src/mcpServer'
import { __resetMock, commands, EventEmitter, Uri, workspace } from './vscode-mock'

const TOKEN = 'a'.repeat(64)
const INITIALIZE = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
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
  server = await startMcpServer({ port: 0, token: TOKEN, version: '1.0.0' })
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
function openPanel(uri: Uri, active = true) {
  const fromViewer = new EventEmitter<unknown>()
  const viewState = new EventEmitter<unknown>()
  const disposed = new EventEmitter<void>()
  const panel = {
    active,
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
        fromViewer.fire({ type: 'agent', body: JSON.stringify(answer) })
      }),
    },
  }
  const ready = () => {
    NiiVueEditorProvider.readyPanels.set(panel as any, uri as any)
    ;(NiiVueEditorProvider as any).panelReady.fire(panel)
  }
  return { panel, ready, viewState, disposed }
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
    await expect(startMcpServer({ port, token: TOKEN, version: '1.0.0' })).rejects.toMatchObject({
      code: 'EADDRINUSE',
    })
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
      viewer.panel.webview.postMessage.mock.calls.filter(([m]) => m.body.text?.includes('read_voxel'))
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

  it.skipIf(process.platform === 'win32')('finds a file by relative and absolute path', async () => {
    expect((await workspaceFile('in.nii')).path).toBe(join(root, 'ws/in.nii'))
    expect((await workspaceFile(join(root, 'ws/in.nii'))).path).toBe(join(root, 'ws/in.nii'))
  })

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

  it('refuses a workspace file that is no image', async () => {
    workspace.workspaceFolders = [{ uri: new Uri('memfs', '', '/ws') }]
    await expect(workspaceFile('.env')).rejects.toThrow('is not a format the viewer opens')
  })

  it('refuses everything without a workspace', async () => {
    workspace.workspaceFolders = undefined
    await expect(workspaceFile(join(root, 'out.nii'))).rejects.toThrow()
  })
})

describe('registerMcp', () => {
  it('starts nothing and makes no token while the setting is off', async () => {
    const readToken = vi.fn()
    workspace.getConfiguration.mockReturnValue({ get: (_key: string, fallback: unknown) => fallback })
    const subscriptions: { dispose(): void }[] = []
    registerMcp({ subscriptions, secrets: { get: readToken } } as any)
    const connection = commands.registerCommand.mock.calls.find(
      ([name]) => name === 'niivue.mcpConnection',
    )?.[1] as () => Promise<unknown>
    expect(await connection()).toBeUndefined()
    expect(readToken).not.toHaveBeenCalled()
  })
})
