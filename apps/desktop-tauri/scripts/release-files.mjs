#!/usr/bin/env node
/**
 * apps/desktop-tauri/scripts/release-files.mjs
 *
 * Checks the files of a desktop release before it is published: every installer
 * must be there, and every file the updater downloads must be signed with the
 * key the app verifies against. Tauri only warns about a wrong key.
 *
 * For a stable version it also writes latest.json, which the installed apps
 * read. A beta gets none, so the updater never offers one.
 *
 * Usage: node release-files.mjs <folder> <version>
 */

import { createHash, createPublicKey, verify } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DOWNLOADS = 'https://github.com/niivue/niivue-vscode/releases/download'

/** File name endings of a release, with the updater platforms each one serves. */
const FILES = {
  'aarch64.dmg': [],
  'x64.dmg': [],
  'aarch64.app.tar.gz': ['darwin-aarch64'],
  'x64.app.tar.gz': ['darwin-x86_64'],
  'amd64.AppImage': ['linux-x86_64-appimage'],
  'amd64.deb': ['linux-x86_64-deb'],
  'x64-setup.exe': ['windows-x86_64'],
}

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

const decodeLines = (base64) => Buffer.from(base64, 'base64').toString('utf8').split('\n')

/**
 * Throws unless `signature` (the content of a Tauri .sig file, a base64-encoded
 * minisign signature) is valid for `bytes` and was made for `version`.
 */
export function verifySignature(bytes, signature, publicKey, version) {
  const key = Buffer.from(decodeLines(publicKey)[1], 'base64')
  const [, signatureLine, commentLine, globalLine] = decodeLines(signature)
  const box = Buffer.from(signatureLine, 'base64')
  if (!key.subarray(2, 10).equals(box.subarray(2, 10))) {
    throw new Error('signed with another key than the one in tauri.conf.json')
  }

  const ed25519 = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, key.subarray(10)]),
    format: 'der',
    type: 'spki',
  })
  // "ED" signs the BLAKE2b hash of the file, "Ed" the file itself.
  const message =
    box.toString('latin1', 0, 2) === 'ED' ? createHash('blake2b512').update(bytes).digest() : bytes
  if (!verify(null, message, ed25519, box.subarray(10))) {
    throw new Error('the signature does not match the file')
  }

  const comment = commentLine.replace(/^trusted comment: /, '')
  const signedComment = Buffer.concat([box.subarray(10), Buffer.from(comment)])
  if (!verify(null, signedComment, ed25519, Buffer.from(globalLine, 'base64'))) {
    throw new Error('the comment of the signature was changed')
  }
  if (!comment.split('\t').includes(`version:${version}`)) {
    throw new Error(`not signed for version ${version}`)
  }
}

/** Checks the files in `folder`. Returns the update manifest and all problems found. */
export function checkReleaseFiles(folder, version, publicKey) {
  const problems = []
  const platforms = {}
  for (const [ending, targets] of Object.entries(FILES)) {
    const name = `NiiVue.Tauri_${version}_${ending}`
    const file = path.join(folder, name)
    if (!existsSync(file) || statSync(file).size === 0) {
      problems.push(`Missing file: ${name}`)
      continue
    }
    if (targets.length === 0) {
      continue
    }
    if (!existsSync(`${file}.sig`)) {
      problems.push(`Missing signature: ${name}.sig`)
      continue
    }
    const signature = readFileSync(`${file}.sig`, 'utf8').trim()
    try {
      verifySignature(readFileSync(file), signature, publicKey, version)
    } catch (error) {
      problems.push(`${name}: ${error.message}`)
      continue
    }
    const url = `${DOWNLOADS}/${encodeURIComponent(`@niivue/tauri@${version}`)}/${name}`
    for (const target of targets) {
      platforms[target] = { url, signature }
    }
  }
  return { manifest: { version, platforms }, problems }
}

function main() {
  const [folder, version] = process.argv.slice(2)
  if (!folder || !version) {
    console.error('Usage: release-files.mjs <folder> <version>')
    process.exit(1)
  }
  const config = new URL('../src-tauri/tauri.conf.json', import.meta.url)
  const { pubkey } = JSON.parse(readFileSync(config, 'utf8')).plugins.updater
  const { manifest, problems } = checkReleaseFiles(folder, version, pubkey)
  if (problems.length > 0) {
    problems.forEach((problem) => console.error(`::error::${problem}`))
    process.exit(1)
  }
  console.log(`All files of ${version} are there and signed.`)
  if (version.includes('-')) {
    return
  }
  writeFileSync(path.join(folder, 'latest.json'), JSON.stringify(manifest, null, 2) + '\n')
  console.log('Wrote latest.json.')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
