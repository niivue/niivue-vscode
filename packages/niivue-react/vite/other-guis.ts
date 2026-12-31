import fs from 'fs'
import path from 'path'
import type { Plugin, Rollup } from 'vite'

/** Puts the licenses of the other GUIs, and of what they contain, next to their code. */
export function otherGuiLicenses(): Plugin {
  return {
    name: 'other-gui-licenses',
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
 * Collects in `files` the chunks that only the GUIs in `src/gui/others` need, for
 * a service worker that must not load them ahead.
 */
export function otherGuiChunks(files: Set<string>): Plugin {
  return {
    name: 'other-gui-chunks',
    apply: 'build',
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((file) => file.type === 'chunk')
      const isOtherGui = ({ facadeModuleId }: Rollup.OutputChunk) =>
        /[/\\]gui[/\\]others[/\\]/.test(facadeModuleId ?? '')
      if (!chunks.some(isOtherGui)) {
        throw new Error('No chunk of another GUI found')
      }
      const needed = new Set<string>()
      const add = (chunk?: Rollup.OutputAsset | Rollup.OutputChunk) => {
        if (chunk?.type !== 'chunk' || needed.has(chunk.fileName) || isOtherGui(chunk)) {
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
