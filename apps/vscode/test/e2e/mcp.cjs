/** Runs inside VS Code's extension host, as the agent and as the person at once. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vscode = require('vscode')

const log = (line) => fs.appendFileSync(process.env.NIIVUE_E2E_LOG, `${line}\n`)
const settle = (ms = 1000) => new Promise((resolve) => setTimeout(resolve, ms))
const setEnabled = (value) =>
  vscode.workspace
    .getConfiguration('niivue.mcp')
    .update('enabled', value, vscode.ConfigurationTarget.Global)

/** What "Copy MCP Connection Command" puts on the clipboard, null if it leaves it alone. */
async function copiedCommand() {
  await vscode.env.clipboard.writeText('unchanged')
  await vscode.commands.executeCommand('niivue.copyMcpCommand')
  const text = await vscode.env.clipboard.readText()
  return text === 'unchanged' ? null : text
}

function post({ url, token }, method, params) {
  return fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
}

async function test(step) {
  await step('nothing runs while the setting is off', async () => {
    assert.equal(await copiedCommand(), null)
  })

  await setEnabled(true)
  await settle()
  const [, url, token] = /(http:\S+) --header "Authorization: Bearer (\w+)"/.exec(
    await copiedCommand(),
  )
  const server = { url, token }
  const call = async (name, args = {}) => {
    const { result, error } = await (
      await post(server, 'tools/call', { name, arguments: args })
    ).json()
    assert.equal(error, undefined, JSON.stringify(error))
    const text = result.content.map((part) => part.text ?? '').join('\n')
    return { ...result, text }
  }
  /** Opens a file and returns what later calls need to name it. */
  const open = async (path) => {
    const { isError, text } = await call('open_file', { path })
    assert.ok(!isError, text)
    const reply = JSON.parse(text.slice(text.indexOf('{')))
    return { tab: reply.tab.id, tiles: reply.tiles }
  }
  const valueAt = async (vox, { tab } = {}) => {
    const { isError, text } = await call('read_voxel', { vox, tab })
    return {
      text,
      value: isError ? null : JSON.parse(text.slice(text.indexOf('{'))).values[0].value,
    }
  }
  /** Sorted, since the viewers come back from a reload in any order. */
  const tabs = async () =>
    JSON.parse((await call('list_tabs')).text).tabs.sort((a, b) => a.id.localeCompare(b.id))

  await step('a client without the token is refused', async () => {
    assert.equal((await post({ url }, 'tools/list', {})).status, 401)
  })

  await step('NIfTI: opens and reads the stored value', async () => {
    assert.equal((await valueAt([3, 4, 2], await open('volume.nii'))).value, 883)
  })

  await step('sets the view and takes a picture of it', async () => {
    const view = await call('set_view', { slice: 'axial' })
    assert.ok(!view.isError, view.text)
    const { content, text } = await call('screenshot', { max_width: 400 })
    const image = content.find((part) => part.type === 'image')
    assert.ok(image, text)
    // An empty canvas packs into far less.
    assert.ok(image.data.length > 1500, `only ${image.data.length} characters: ${text}`)
  })

  await step('MHD: brings its data file', async () => {
    const volume = await open('volume.mhd')
    // In MHD and DICOM x and y run the other way, so voxel (3, 4) counts from the far corner.
    assert.equal((await valueAt([3, 4, 2], volume)).value, 12 + 20 * 11 + 400 * 2)
  })

  await step('DICOM: one slice brings the whole series', async () => {
    const volume = await open('series/slice2.dcm')
    assert.equal(volume.tiles.length, 1)
    const { value, text: answer } = await valueAt([3, 4, 4], volume)
    assert.equal(value, 12 + 20 * 11 + 400 * 4, answer)
    assert.match((await valueAt([0, 0, 5], volume)).text, /16 x 16 x 5/)
  })

  await step('with several viewers open, a call that names none fails and lists them', async () => {
    const { value, text } = await valueAt([3, 4, 2])
    assert.equal(value, null)
    assert.match(text, /Several viewers are open.*volume\.nii.*volume\.mhd.*slice2\.dcm/)
  })

  await step('a viewer is itself again after its page reloads', async () => {
    const before = await tabs()
    await vscode.commands.executeCommand('workbench.action.webview.reloadWebviewAction')
    await settle(3000)
    assert.deepEqual(await tabs(), before)
    assert.equal((await valueAt([3, 4, 2], await open('volume.nii'))).value, 883)
  })

  await step('a file outside the workspace is refused', async () => {
    const { isError, text } = await call('open_file', { path: '../outside.nii' })
    assert.ok(isError, text)
  })

  await step('switched off, it answers no more', async () => {
    await setEnabled(false)
    await settle()
    await assert.rejects(post(server, 'tools/list', {}))
  })
}

exports.run = async () => {
  const clipboard = await vscode.env.clipboard.readText()
  try {
    await vscode.extensions.getExtension('KorbinianEckstein.niivue').activate()
    await test(async (name, body) => {
      const start = Date.now()
      try {
        await body()
        log(`ok      ${name} (${Date.now() - start} ms)`)
      } catch (error) {
        log(`FAILED  ${name}: ${error.message}`)
        throw error
      }
    })
  } finally {
    await vscode.env.clipboard.writeText(clipboard)
  }
}
