import * as vscode from 'vscode'
import type { RunningMcpServer } from './mcpServer'

const TOKEN_KEY = 'niivue.mcp.token'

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
    if (!isEnabled()) {
      return
    }
    const port = vscode.workspace.getConfiguration('niivue.mcp').get<number>('port', 4243)
    try {
      // Loaded on demand: it needs Node, which the browser version (vscode.dev) lacks.
      const { startMcpServer } = await import('./mcpServer')
      const token = await connectionToken(context)
      // It may have been turned off meanwhile.
      if (!isEnabled()) {
        return
      }
      server = await startMcpServer({
        port,
        token,
        version: context.extension.packageJSON.version,
        isWanted: isEnabled,
      })
      if (!isEnabled()) {
        server.dispose()
        server = undefined
      }
    } catch (error) {
      const inUse = (error as { code?: unknown }).code === 'EADDRINUSE'
      vscode.window.showWarningMessage(
        inUse
          ? `NiiVue: port ${port} is in use, so agents cannot reach this window. Another VS Code window may already serve them.`
          : `NiiVue: the MCP server did not start: ${error instanceof Error ? error.message : String(error)}`,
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
      if (!server) {
        vscode.window.showWarningMessage('NiiVue: the MCP server is not running in this window.')
        return
      }
      const token = await connectionToken(context)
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
