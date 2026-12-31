import * as vscode from 'vscode'
import { NiiVueEditorProvider } from './editorProvider'
import type { RunningMcpServer } from './mcpServer'

const TOKEN_KEY = 'niivue.mcp.token'
const PORT_KEY = 'niivue.mcp.port'
/** Below the ports that systems hand out for outgoing connections. */
const PORTS = { first: 20_000, count: 12_000 }
const PORT_TRIES = 10

/** Runs the MCP server while `niivue.mcp.enabled` is on. */
export function registerMcp(context: vscode.ExtensionContext): void {
  let server: RunningMcpServer | undefined
  let isDisposed = false
  let lastChange: Promise<void> = Promise.resolve()
  const isEnabled = () =>
    !isDisposed && vscode.workspace.getConfiguration('niivue.mcp').get<boolean>('enabled', false)

  const apply = async () => {
    server?.dispose()
    server = undefined
    // Without a folder there is nothing to open, and no workspace to keep the token for.
    if (!isEnabled() || !vscode.workspace.workspaceFolders?.length) {
      return
    }
    try {
      server = await start(context, isEnabled)
      if (!isEnabled()) {
        server?.dispose()
        server = undefined
      }
    } catch (error) {
      vscode.window.showWarningMessage(
        `NiiVue: the MCP server did not start: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  const applyInTurn = () => (lastChange = lastChange.then(apply))

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('niivue.mcp')) {
        applyInTurn()
      }
    }),
    vscode.commands.registerCommand('niivue.copyMcpCommand', async () => {
      await lastChange
      const token = server && (await connectionToken(context))
      // It can be turned off while the token is read.
      if (!server) {
        vscode.window.showWarningMessage(
          'NiiVue: the MCP server is not running in this window. It needs an open folder and the setting "niivue.mcp.enabled".',
        )
        return
      }
      await vscode.env.clipboard.writeText(
        `claude mcp add --transport http niivue ${server.url} --header "Authorization: Bearer ${token}"`,
      )
      vscode.window.showInformationMessage(
        'Copied the command that connects Claude Code. It holds a secret token: do not share it.',
      )
    }),
    {
      dispose: () => {
        isDisposed = true
        server?.dispose()
      },
    },
  )
  applyInTurn()
}

/**
 * Starts the server on the workspace's own port, so that an agent finds it again
 * and two windows do not compete. Takes another port only if that one is taken.
 */
async function start(
  context: vscode.ExtensionContext,
  isWanted: () => boolean,
): Promise<RunningMcpServer | undefined> {
  if (!globalThis.crypto || !globalThis.Request) {
    throw new Error('it needs a newer version of VS Code.')
  }
  // Loaded on demand: it is large, and needs Node, which the browser version (vscode.dev) lacks.
  const { startMcpServer } = await import('./mcpServer')
  const token = await connectionToken(context)
  const known = context.workspaceState.get<number>(PORT_KEY)
  let port = known ?? randomPort()
  for (let tries = 1; isWanted(); tries++) {
    try {
      const server = await startMcpServer({
        editor: NiiVueEditorProvider,
        port,
        token,
        version: context.extension.packageJSON.version,
        isWanted,
      })
      if (port !== known) {
        // If it cannot be stored, the next start picks another port and nothing else is lost.
        await context.workspaceState.update(PORT_KEY, port).then(undefined, console.error)
        if (known !== undefined) {
          vscode.window.showWarningMessage(
            `NiiVue: port ${known} was taken, so the MCP server moved to ${port}. Remove the old connection from your agent (claude mcp remove niivue) and connect it again with "NiiVue: Copy MCP Connection Command".`,
          )
        }
      }
      return server
    } catch (error) {
      // Windows reports a port it has reserved as EACCES.
      const isTaken = ['EADDRINUSE', 'EACCES'].includes((error as { code?: string }).code ?? '')
      if (!isTaken || tries === PORT_TRIES) {
        throw error
      }
      port = randomPort()
    }
  }
  return undefined
}

function randomPort(): number {
  return PORTS.first + Math.floor(Math.random() * PORTS.count)
}

/**
 * The secret a client must present, kept in VS Code's secret storage. Each
 * workspace has its own, so a client never reaches the images of another one
 * whose window has taken over the port.
 */
async function connectionToken(context: vscode.ExtensionContext): Promise<string> {
  const key = `${TOKEN_KEY}:${context.storageUri?.toString() ?? ''}`
  const stored = await context.secrets.get(key)
  if (stored) {
    return stored
  }
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32))
  const token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  await context.secrets.store(key, token)
  return token
}
