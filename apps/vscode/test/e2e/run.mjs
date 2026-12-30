/**
 * Drives the built extension in a real VS Code: `pnpm run build && pnpm run test:e2e`.
 * VS Code is downloaded, or set VSCODE_PATH to one that is installed. The profile
 * and the workspace are temporary, so neither settings nor extensions are touched.
 */
import { runTests } from '@vscode/test-electron'
import { buildSync } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeSampleFiles } from './sampleFiles.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'niivue-e2e-')))
const workspace = path.join(root, 'workspace')
writeSampleFiles(workspace, path.join(root, 'outside.nii'))
const contract = path.join(root, 'contract.cjs')
buildSync({
  entryPoints: [path.resolve(here, '../../../../packages/viewer-protocol/test/contract.ts')],
  outfile: contract,
  bundle: true,
  platform: 'node',
  format: 'cjs',
})

let exitCode = 0
try {
  await runTests({
    vscodeExecutablePath: process.env.VSCODE_PATH,
    extensionDevelopmentPath: path.resolve(here, '../..'),
    extensionTestsPath: path.join(here, 'mcp.cjs'),
    extensionTestsEnv: {
      NIIVUE_E2E_LOG: path.join(root, 'log.txt'),
      NIIVUE_E2E_CONTRACT: contract,
    },
    launchArgs: [
      workspace,
      `--user-data-dir=${path.join(root, 'profile')}`,
      `--extensions-dir=${path.join(root, 'extensions')}`,
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
      // WebGL2 on machines without a GPU, such as CI runners.
      '--enable-unsafe-swiftshader',
    ],
  })
} catch (error) {
  console.error(error)
  exitCode = 1
}
const log = path.join(root, 'log.txt')
console.log(fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : 'The test did not start.')
fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
process.exit(exitCode)
