// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkReleaseFiles } from '../scripts/release-files.mjs'
import config from '../src-tauri/tauri.conf.json'

// The content "installer", signed for 0.5.0 and for 0.5.0-beta.7 with the
// public test key of tauri-apps/plugins-workspace.
const PUBLIC_KEY =
  'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEUwNDRGMjkwRjg2MDhCRDAKUldUUWkyRDRrUEpFNEQ4SmdwcU5PaXl6R2ZRUUNvUnhIaVkwVUltV0NMaEx6VTkrWVhpT0ZqeEEK'
const SIGNATURES = {
  '0.5.0':
    'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVUUWkyRDRrUEpFNE9zdC9ZSTI2SEVueG5EWG1ZTEN4b3dxRk9hblVubjJldXNOcmt3OFRhRDlDUnVzVXo3a293eWR6U2FTL3NWa1VZdU9XNmF6YlRkN0ZMVHNnOHZMbVFFPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4MTkzNTA3CWZpbGU6c2FtcGxlLmRhdAl2ZXJzaW9uOjAuNS4wCkJVb254Qm1vTHZjdDdWdmMyWXl1QjFkZkx0L3loQ1J1cERVQlVoMjk0ZHFVaTNVVWQzRjdTaHA4d2hBWWVCbXRCaVRRdm1sWlg0NkNpV1hTL2ZLZEJnPT0K',
  '0.5.0-beta.7':
    'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVUUWkyRDRrUEpFNEt2cXY2bC9Ldy9aK2E2M0lobEFrRXNLdlNqS3VaeGQzOWQrU2hGbEltZkxtSTVpYzcrOG5PTzNRNHpDdno1NytsVVJuckRjR2VDUW1IYmhyTmRvdUFBPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4MTkzNTE0CWZpbGU6c2FtcGxlLWJldGEuNy5kYXQJdmVyc2lvbjowLjUuMC1iZXRhLjcKdk9SejhXTENaS05PWDRlcnpOT1F4NDU3Tlg2bjdrSHNqRDdpT2N1Q0VNeE4rNENleThudVpTb2VtNzYxeDFCa0hZQnp3aHlpR0hvQkFoZzMzUmpwRFE9PQo=',
}

const ENDINGS = [
  'aarch64.dmg',
  'x64.dmg',
  'aarch64.app.tar.gz',
  'x64.app.tar.gz',
  'amd64.AppImage',
  'amd64.deb',
  'x64-setup.exe',
]

describe('checkReleaseFiles', () => {
  let folder

  const file = (version, ending) => path.join(folder, `NiiVue.Tauri_${version}_${ending}`)

  const writeRelease = (version) => {
    for (const ending of ENDINGS) {
      writeFileSync(file(version, ending), 'installer')
      if (!ending.endsWith('.dmg')) {
        writeFileSync(`${file(version, ending)}.sig`, SIGNATURES[version])
      }
    }
  }

  const problemsOf = (version) => checkReleaseFiles(folder, version, PUBLIC_KEY).problems

  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'niivue-release-'))
  })

  afterEach(() => {
    rmSync(folder, { recursive: true })
  })

  it('lists the download of every platform', () => {
    writeRelease('0.5.0')

    const { manifest, problems } = checkReleaseFiles(folder, '0.5.0', PUBLIC_KEY)

    expect(problems).toEqual([])
    expect(manifest.version).toBe('0.5.0')
    expect(Object.keys(manifest.platforms).sort()).toEqual([
      'darwin-aarch64',
      'darwin-x86_64',
      'linux-x86_64-appimage',
      'linux-x86_64-deb',
      'windows-x86_64',
    ])
    expect(manifest.platforms['windows-x86_64']).toEqual({
      url: 'https://github.com/niivue/niivue-vscode/releases/download/%40niivue%2Ftauri%400.5.0/NiiVue.Tauri_0.5.0_x64-setup.exe',
      signature: SIGNATURES['0.5.0'],
    })
  })

  it('accepts a beta', () => {
    writeRelease('0.5.0-beta.7')
    expect(problemsOf('0.5.0-beta.7')).toEqual([])
  })

  it.each(ENDINGS)('reports a missing %s', (ending) => {
    writeRelease('0.5.0')
    rmSync(file('0.5.0', ending))
    expect(problemsOf('0.5.0')).toEqual([`Missing file: NiiVue.Tauri_0.5.0_${ending}`])
  })

  it('reports an empty file and a missing signature', () => {
    writeRelease('0.5.0')
    writeFileSync(file('0.5.0', 'x64.dmg'), '')
    rmSync(`${file('0.5.0', 'amd64.deb')}.sig`)
    expect(problemsOf('0.5.0')).toEqual([
      'Missing file: NiiVue.Tauri_0.5.0_x64.dmg',
      'Missing signature: NiiVue.Tauri_0.5.0_amd64.deb.sig',
    ])
  })

  it('reports a file that was changed after signing', () => {
    writeRelease('0.5.0')
    writeFileSync(file('0.5.0', 'x64-setup.exe'), 'tampered')
    expect(problemsOf('0.5.0')).toEqual([
      'NiiVue.Tauri_0.5.0_x64-setup.exe: the signature does not match the file',
    ])
  })

  it('reports a signature made for another version', () => {
    writeRelease('0.5.0')
    writeFileSync(`${file('0.5.0', 'x64-setup.exe')}.sig`, SIGNATURES['0.5.0-beta.7'])
    expect(problemsOf('0.5.0')).toEqual([
      'NiiVue.Tauri_0.5.0_x64-setup.exe: not signed for version 0.5.0',
    ])
  })

  it('reports files signed with another key than the one the app ships', () => {
    writeRelease('0.5.0')
    const { pubkey } = config.plugins.updater

    const { problems } = checkReleaseFiles(folder, '0.5.0', pubkey)

    expect(problems).toHaveLength(5)
    expect(problems[0]).toContain('signed with another key')
  })
})
