import { hdrToArrayBuffer } from '@niivue/niivue'
import { toBase64 } from '../document'
import type { ExtendedNiivue } from '../events'
import {
  checksum,
  hasMask,
  imageName,
  maskName,
  maskSources,
  sourceOf,
  type MaskSource,
} from './mask'

/** Shorter than a user needs to close the viewer, and once for quick strokes. */
const DELAY_MS = 500
/** The user may draw on meanwhile, so the page is blocked for less than a frame at a time. */
const BLOCK_MS = 8
const BLOCK_VOXELS = 1 << 18
const HEADER_BYTES = 352

let blockedSince = 0
async function breathe() {
  if (performance.now() - blockedSince > BLOCK_MS) {
    await new Promise((resolve) => setTimeout(resolve))
    blockedSince = performance.now()
  }
}

const NIFTI_INTENT_LABEL = 1002

/** The voxels of this moment, for work that goes on while the user edits the mask. */
function copyOf(nv: ExtendedNiivue, { volume, isDrawing }: MaskSource) {
  const { buffer, byteOffset, byteLength } = volume.img as Uint8Array
  const bytes = new Uint8Array(buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer)
  const voxels = new (volume.img!.constructor as Uint8ArrayConstructor)(bytes.buffer)
  const header = new Uint8Array(HEADER_BYTES)
  // As `saveVolume` writes it.
  const drawing = {
    ...{ scl_slope: 1, scl_inter: 0, cal_max: 0, cal_min: 0, intent_name: '' },
    ...(nv.drawColormap?.toLowerCase() === 'freesurfer'
      ? { intent_code: NIFTI_INTENT_LABEL, intent_name: 'freesurfer' }
      : {}),
  }
  header.set(
    isDrawing
      ? hdrToArrayBuffer({ ...volume.hdr, ...drawing } as typeof volume.hdr, true)
      : hdrToArrayBuffer(volume.hdr),
  )
  return { header, bytes, voxels, order: isDrawing ? nv.volumes[0]! : null }
}
type MaskCopy = ReturnType<typeof copyOf>

async function checksumOf({ voxels }: MaskCopy): Promise<number> {
  let sum = 0
  for (let start = 0; start < voxels.length; start += BLOCK_VOXELS) {
    sum = checksum(voxels, start, Math.min(start + BLOCK_VOXELS, voxels.length), sum)
    await breathe()
  }
  return sum
}

/** NiiVue holds a drawing in RAS order, while its file has the order of the image. */
async function inFileOrder({ bytes, order }: MaskCopy): Promise<Uint8Array<ArrayBuffer>> {
  const [, nx, ny, nz] = order?.dimsRAS ?? []
  const { img2RASstep: step, img2RASstart: start } = order ?? {}
  if (!step || !start || !nx || !ny || !nz) {
    return bytes
  }
  const file = new Uint8Array(bytes.length)
  for (let z = 0, i = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      let at = start[0]! + start[1]! + y * step[1]! + start[2]! + z * step[2]!
      for (let x = 0; x < nx; x++, i++, at += step[0]!) {
        if (bytes[i]) {
          file[at] = bytes[i]!
        }
      }
    }
    await breathe()
  }
  return file
}

async function gzip(parts: Uint8Array<ArrayBuffer>[]): Promise<Uint8Array> {
  const { readable, writable } = new CompressionStream('gzip')
  const result = new Response(readable).arrayBuffer()
  const writer = writable.getWriter()
  for (const part of parts) {
    for (let i = 0; i < part.length; i += BLOCK_VOXELS) {
      await writer.write(part.subarray(i, i + BLOCK_VOXELS))
      await breathe()
    }
  }
  await writer.close()
  return new Uint8Array(await result)
}

/**
 * Hands the unsaved masks of a scene to a host that keeps a copy of them, as an
 * `unsavedMasks` message that replaces the last one of the scene. It has no
 * masks once all are saved or erased. As this takes a moment, `maskCopyPending`
 * tells the host that the copy it has may be old, until `maskCopyDone`.
 */
export function createMaskKeeper(isSaved: (nv: ExtendedNiivue, checksum: number) => boolean) {
  const scenes = new WeakMap<
    ExtendedNiivue,
    { id: number; kept: string; isPending: boolean; timer?: ReturnType<typeof setTimeout> }
  >()
  let count = 0
  let last = Promise.resolve()

  // Streamlit types `vscode` as undefined.
  const post = (message: unknown) => vscode!.postMessage(message)

  const handOver = async (nv: ExtendedNiivue) => {
    const scene = scenes.get(nv)!
    const name = nameOf(nv)
    blockedSince = performance.now()
    const copies = maskSources(nv).map((source) => copyOf(nv, source))
    const unsaved: { filename: string; checksum: number; copy: MaskCopy }[] = []
    let count = 0
    for (const copy of copies) {
      const checksum = await checksumOf(copy)
      if (checksum !== 0) {
        const filename = maskName(name.image, count++)
        if (!isSaved(nv, checksum)) {
          unsaved.push({ filename, checksum, copy })
        }
      }
    }
    const kept = unsaved.map(({ checksum }) => checksum).join()
    if (kept === scene.kept) {
      return
    }
    const masks = []
    for (const { filename, copy } of unsaved) {
      const bytes = await gzip([copy.header, await inFileOrder(copy)])
      masks.push({ filename, mimeType: 'application/gzip', data: toBase64(bytes) })
    }
    post({ type: 'unsavedMasks', body: { ...name, masks } })
    scene.kept = kept
  }

  const nameOf = (nv: ExtendedNiivue) => ({
    scene: scenes.get(nv)!.id,
    image: imageName(nv),
    source: sourceOf(nv),
  })

  return {
    /** Call it after every change of the scene, and without a delay after every save. */
    check(nv: ExtendedNiivue, delay = DELAY_MS) {
      const scene = scenes.get(nv) ?? { id: count++, kept: '', isPending: false }
      scenes.set(nv, scene)
      if (!scene.isPending && (scene.kept || hasMask(nv))) {
        scene.isPending = true
        post({ type: 'maskCopyPending', body: nameOf(nv) })
      }
      clearTimeout(scene.timer)
      const timer = setTimeout(() => {
        last = last
          .then(() => handOver(nv))
          .then(() => {
            if (scene.isPending && scene.timer === timer) {
              scene.isPending = false
              post({ type: 'maskCopyDone', body: nameOf(nv) })
            }
          })
          .catch((error) => console.error(error))
      }, delay)
      scene.timer = timer
    },
  }
}
