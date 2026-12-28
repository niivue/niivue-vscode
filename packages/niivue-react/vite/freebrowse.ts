import fs from 'fs'
import path from 'path'
import type { Plugin, Rollup } from 'vite'

/** Puts the licenses of FreeBrowse and of what it contains next to its code. */
export function freeBrowseLicenses(): Plugin {
  return {
    name: 'freebrowse-licenses',
    apply: 'build',
    generateBundle() {
      const source = fs
        .readFileSync(path.join(__dirname, 'freebrowse-licenses.txt'), 'utf8')
        .replace(/\r\n/g, '\n')
      const { version } = JSON.parse(
        fs.readFileSync(path.join(__dirname, '../node_modules/freebrowse/package.json'), 'utf8'),
      )
      // Another version can contain other packages, so the text needs a look.
      if (!source.startsWith(`FreeBrowse ${version}\n`)) {
        throw new Error(`freebrowse-licenses.txt is not for FreeBrowse ${version}`)
      }
      this.emitFile({ type: 'asset', fileName: 'freebrowse-licenses.txt', source })
    },
  }
}

/**
 * Collects in `files` the chunks that only FreeBrowse needs, for a service
 * worker that must not load them ahead.
 */
export function freeBrowseChunks(files: Set<string>): Plugin {
  return {
    name: 'freebrowse-chunks',
    apply: 'build',
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((file) => file.type === 'chunk')
      const isFreeBrowse = (chunk: Rollup.OutputChunk) => chunk.name === 'freeBrowseGui'
      if (!chunks.some(isFreeBrowse)) {
        throw new Error('No chunk of FreeBrowse found')
      }
      const needed = new Set<string>()
      const add = (chunk?: Rollup.OutputAsset | Rollup.OutputChunk) => {
        if (chunk?.type !== 'chunk' || needed.has(chunk.fileName) || isFreeBrowse(chunk)) {
          return
        }
        needed.add(chunk.fileName)
        for (const name of [...chunk.imports, ...chunk.dynamicImports]) {
          add(bundle[name])
        }
      }
      chunks.filter((chunk) => chunk.isEntry).forEach(add)
      chunks
        .filter(({ fileName }) => !needed.has(fileName))
        .forEach(({ fileName }) => files.add(fileName))
    },
  }
}
