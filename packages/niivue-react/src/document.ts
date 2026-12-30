import type { SceneDocument } from '@niivue/viewer-protocol'
import { indentJsonNvd, looksLikeJsonNvd, normalizeJsonNvd } from './nvd-json'

/**
 * `.nvd` (NiiVue scene document) import/export helpers for browser hosts.
 *
 * NiiVue v1 serializes a scene with `nv.serializeDocument()` as CBOR bytes, or
 * as JSON with `{ format: 'json' }`, and `nv.loadDocument(string | File)` reads
 * either. A JSON document is completed on the way in (see `nvd-json.ts`); the
 * live NiiVue instance stays the source of truth and does the scene restore.
 */

/** The path of a URL, without its query and fragment; any other name as it is. */
function pathOf(name: string): string {
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(name)) {
    try {
      return new URL(name).pathname
    } catch {
      // Not a parsable URL; treat it as a plain name.
    }
  }
  return name
}

/** True for a web URL, which relative links in a document can resolve against. */
export function isWebUrl(name: string): boolean {
  return /^https?:\/\//i.test(name)
}

/** True for a filename or URL that is a NiiVue scene document (CBOR or JSON form). */
export function isNvdFile(name: string): boolean {
  const n = pathOf(name).toLowerCase()
  return n.endsWith('.nvd') || n.endsWith('.nvd.json')
}

/**
 * Return the `.nvd` bytes that `nv.loadDocument` accepts. A CBOR file is
 * passed through untouched; a JSON file is completed so a sparse, hand-authored
 * scene loads too, with relative links resolved against `baseUrl` when given.
 * NiiVue handles any gzip wrapping of CBOR internally.
 */
export function parseNvd(buffer: ArrayBuffer | ArrayBufferView, baseUrl?: string): SceneDocument {
  const bytes = ArrayBuffer.isView(buffer)
    ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    : new Uint8Array(buffer)
  return looksLikeJsonNvd(bytes) ? normalizeJsonNvd(bytes, baseUrl) : bytes
}

/** Read a dropped/picked `.nvd` File (or Blob) into the bytes to load. */
export async function readNvdFile(file: Blob): Promise<SceneDocument> {
  return parseNvd(await file.arrayBuffer())
}

/**
 * A scene document waiting for its canvas: its bytes, or only the URL to fetch
 * them from. The URL a document came from is also what relative image links in
 * a JSON document resolve against.
 */
export type DocumentSource = { name: string; data?: ArrayBuffer | ArrayBufferView; url?: string }

/** The file `nv.loadDocument` reads for a pending document. */
export async function documentFile(source: DocumentSource): Promise<File> {
  let { data, url } = source
  if (!data) {
    if (!url) {
      throw new Error(`No content for ${source.name}`)
    }
    const response = await fetch(url)
    if (!response.ok) {
      throw new Error(`Could not fetch ${source.name}: HTTP ${response.status}`)
    }
    data = await response.arrayBuffer()
    url = response.url || url
  }
  const name = pathOf(source.name).split(/[/\\]/).pop() || 'document.nvd'
  return new File([new Uint8Array(parseNvd(data, url))], name)
}

function triggerDownload(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Revoke on the next tick so the click has been dispatched.
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

/**
 * Saves bytes as a file for a host that should not rely on a browser download.
 * Resolves to where the file went, or null when the user cancelled.
 */
export type FileSaver = (
  bytes: Uint8Array<ArrayBuffer>,
  filename: string,
  mimeType: string,
  options?: { cite?: boolean },
) => Promise<string | null>

let hostFileSaver: FileSaver | null = null

/** Let a host save files itself, e.g. through a native save dialog. */
export function setFileSaver(saver: FileSaver | null): void {
  hostFileSaver = saver
}

/** The saver the host registered, or else `pageFileSaver`. */
export function currentFileSaver(): FileSaver {
  return hostFileSaver ?? pageFileSaver
}

/** Save bytes as a file through `currentFileSaver`. */
export const saveFile: FileSaver = (...file) => currentFileSaver()(...file)

/**
 * Save bytes as a file in what this page has: in webview
 * hosts (VS Code, JupyterLab), which cannot start a download, as a base64
 * `saveFile` message to the host; every other host downloads them. With
 * `cite`, a webview host adds the citation to its own "saved" notice.
 *
 * Resolves to where the file went, for the viewer to report: the download's
 * file name or the host saver's location. Null when the user cancelled or a
 * webview host reports the save itself.
 */
export async function pageFileSaver(
  bytes: Uint8Array<ArrayBuffer>,
  filename: string,
  mimeType: string,
  options: { cite?: boolean } = {},
): Promise<string | null> {
  if (typeof vscode === 'object') {
    vscode.postMessage({
      type: 'saveFile',
      body: { filename, mimeType, data: toBase64(bytes), cite: options.cite === true },
    })
    return null
  }
  triggerDownload(new Blob([bytes], { type: mimeType }), filename)
  return filename
}

let saveCount = 0

/**
 * `pageFileSaver`, which in a webview also waits for the host. Resolves to where
 * the file went, or null when the user cancelled or it could not be written. The
 * host suggests the folder of `source`, the `uri` it sent the image with.
 */
export async function saveInHost(
  bytes: Uint8Array<ArrayBuffer>,
  filename: string,
  mimeType: string,
  source?: string,
): Promise<string | null> {
  if (typeof vscode !== 'object') {
    return pageFileSaver(bytes, filename, mimeType)
  }
  const id = `save-${++saveCount}`
  const answer = new Promise<string | null>((resolve) => {
    const listener = ({ data }: MessageEvent) => {
      if (data?.type === 'fileSaved' && data.body?.id === id) {
        window.removeEventListener('message', listener)
        resolve(data.body.path ?? null)
      }
    }
    window.addEventListener('message', listener)
  })
  vscode.postMessage({
    type: 'saveFile',
    body: { id, filename, mimeType, data: toBase64(bytes), cite: false, source },
  })
  return answer
}

export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  // Chunked: spreading a large array into fromCharCode overflows the stack.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

/** Save a scene document as native CBOR `.nvd` bytes (the output of `nv.serializeDocument()`). */
export function downloadNvd(doc: SceneDocument, filename = 'scene.nvd'): Promise<string | null> {
  const name = isNvdFile(filename) ? filename : `${filename}.nvd`
  // Copy into a fresh ArrayBuffer-backed view so the file owns standalone bytes.
  return saveFile(new Uint8Array(doc), name, 'application/octet-stream')
}

/**
 * Save a scene document as readable JSON: NiiVue's JSON serialization
 * (`nv.serializeDocument({ format: 'json' })`), indented. It re-opens here and
 * in anything else built on NiiVue.
 */
export function downloadSceneJson(
  json: Uint8Array,
  filename = 'scene.nvd.json',
): Promise<string | null> {
  const name = filename.toLowerCase().endsWith('.json') ? filename : `${filename}.json`
  return saveFile(new Uint8Array(indentJsonNvd(json)), name, 'application/json')
}
