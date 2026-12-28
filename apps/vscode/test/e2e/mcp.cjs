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

class NotOffered extends Error {}

/**
 * The viewer commands of `@niivue/viewer-protocol` over the agent's tools. The
 * commands let a call leave out the only scene, the tools do not.
 */
function commandsOver(ask, open) {
  const withScene = async ({ scene, ...args } = {}) => {
    const { scenes } = await ask('list_scenes')
    return { ...args, scene: scene ?? (scenes.length === 1 ? scenes[0].scene : undefined) }
  }
  const point = ({ at = {}, ...options } = {}) => ({ ...at, ...options })
  const view = async (tool, args) => {
    const { image, scene, file, name, series, folder, ...answer } = await ask(
      tool,
      await withScene(args),
    )
    return tool === 'read_voxel' ? { scene, ...answer } : answer
  }
  return {
    async openFiles(files, { add } = {}) {
      if (add) throw new NotOffered('no tool adds a file to a scene')
      const opened = []
      for (const file of files) {
        opened.push(...(await open(file)))
      }
      return opened.map(({ scene }) => scene)
    },
    async describeScenes() {
      const { scenes } = await ask('list_scenes')
      return scenes.map(({ tab, file, series, folder, ...scene }) => scene)
    },
    getView: (options) => view('get_view', options),
    setView: (change, options) => view('set_view', { ...change, ...options }),
    readVoxel: (options) => view('read_voxel', point(options)),
    async screenshot({ maxWidth, ...options } = {}) {
      const args = await withScene({ max_width: maxWidth, ...options })
      const { image, scene, file, name, series, folder, ...size } = await ask('screenshot', args)
      const data = Uint8Array.from(Buffer.from(image.data, 'base64'))
      return { data, mimeType: image.mimeType, ...size }
    },
  }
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
  /** The answer of a tool, and its picture if it has one; an error is thrown. */
  const ask = async (name, args) => {
    const { isError, text, content } = await call(name, args)
    if (isError) throw new Error(text)
    return { ...JSON.parse(text), image: content.find((part) => part.type === 'image') }
  }
  const open = async (path) => (await ask('open_file', { path })).scenes
  const valueAt = async (vox, { scene } = {}) =>
    (await ask('read_voxel', { vox, scene })).values[0].value

  await step('a client without the token is refused', async () => {
    assert.equal((await post({ url }, 'tools/list', {})).status, 401)
  })

  await step('NIfTI: opens and reads the stored value', async () => {
    const [scene] = await open('volume.nii')
    assert.equal(await valueAt([3, 4, 2], scene), 883)
  })

  await step('MHD: brings its data file', async () => {
    const [scene] = await open('volume.mhd')
    // In MHD and DICOM x and y run the other way, so voxel (3, 4) counts from the far corner.
    assert.equal(await valueAt([3, 4, 2], scene), 12 + 20 * 11 + 400 * 2)
  })

  await step('DICOM: one slice brings the whole series', async () => {
    const [scene, ...others] = await open('series/slice2.dcm')
    assert.equal(others.length, 0)
    assert.deepEqual(scene.volumes[0].dims, [16, 16, 5])
    assert.equal(await valueAt([3, 4, 4], scene), 12 + 20 * 11 + 400 * 4)
  })

  await step('DICOM: two series of a folder are two scenes', async () => {
    const scenes = await open('two-series/series2-slice1.dcm')
    assert.equal(scenes.length, 2)
    assert.notEqual(scenes[0].scene, scenes[1].scene)
    const values = []
    for (const { scene, volumes } of scenes) {
      const answer = await ask('read_voxel', { vox: [3, 4, 4], scene })
      const { file, series, folder } = answer
      assert.deepEqual(
        { file, series, folder },
        { file: undefined, series: volumes[0].name, folder: 'two-series' },
      )
      values.push(answer.values[0].value)
    }
    const value = 12 + 20 * 11 + 400 * 4
    assert.deepEqual(values.sort(), [value, 5000 + value])
  })

  await step('NaN is told apart from no voxel', async () => {
    const [scene] = await open('nan.nii')
    assert.equal(await valueAt([3, 4, 2], scene), 'NaN')
  })

  await step('a call that names no scene fails and lists them', () =>
    assert.rejects(valueAt([3, 4, 2]), /names no scene.*volume\.nii.*volume\.mhd.* in series\)/),
  )

  await step('the file or folder of each scene shows it again', async () => {
    const { scenes } = await ask('list_scenes')
    assert.equal(scenes.length, 6)
    for (const { scene, file, folder } of scenes) {
      const shown = await open(file ?? folder)
      assert.ok(
        shown.some((other) => other.scene === scene),
        file ?? folder,
      )
    }
  })

  await step('DICOM: a folder opens like one of its files', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors')
    const scenes = await open('two-series')
    assert.equal(scenes.length, 2)
    const again = await open('two-series')
    assert.deepEqual(
      again.map(({ scene }) => scene),
      scenes.map(({ scene }) => scene),
    )
    await open('volume.nii')
  })

  await step('after its page reloads, a viewer has its image under a new name', async () => {
    const [before] = await open('volume.nii')
    await vscode.commands.executeCommand('workbench.action.webview.reloadWebviewAction')
    await settle(3000)
    await assert.rejects(valueAt([3, 4, 2], before), /There is no scene/)
    const [after] = await open('volume.nii')
    assert.equal(await valueAt([3, 4, 2], after), 883)
  })

  await step('compared files keep their own path', async () => {
    const [folder] = vscode.workspace.workspaceFolders
    const paths = ['baseline/T1.nii', 'followup/T1.nii']
    const uris = paths.map((path) => vscode.Uri.joinPath(folder.uri, path).toString())
    await vscode.commands.executeCommand('niiVue.compareFromExplorer', undefined, uris)
    let compared = []
    for (let i = 0; i < 20 && compared.length < 2; i++) {
      await settle(500)
      const { scenes } = await ask('list_scenes')
      compared = scenes.filter(({ file }) => paths.includes(file))
    }
    const values = {}
    for (const scene of compared) {
      values[scene.file] = await valueAt([3, 4, 2], scene)
    }
    assert.deepEqual(values, { 'baseline/T1.nii': 883, 'followup/T1.nii': 884 })
  })

  const { viewerContract } = require(process.env.NIIVUE_E2E_CONTRACT)
  const [folder] = vscode.workspace.workspaceFolders
  for (const [i, { name, needs, run }] of viewerContract.entries()) {
    const commands = commandsOver(ask, async (file) => {
      const path = `contract-${i}/${file.name}`
      const uri = vscode.Uri.joinPath(folder.uri, path)
      await vscode.workspace.fs.writeFile(uri, new Uint8Array(file.data))
      return open(path)
    })
    const missing = needs.filter((method) => !(method in commands))
    if (missing.length > 0) {
      log(`skipped contract: ${name} (no tool for ${missing.join(', ')})`)
      continue
    }
    await vscode.commands.executeCommand('workbench.action.closeAllEditors')
    await step(`contract: ${name}`, () => run(commands))
  }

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
        if (error instanceof NotOffered) {
          log(`skipped ${name} (${error.message})`)
          return
        }
        log(`FAILED  ${name}: ${error.message}`)
        throw error
      }
    })
  } finally {
    await vscode.env.clipboard.writeText(clipboard)
  }
}
