import type { ExtendedNiivue } from '../events'

/** FreeBrowse turns a drawing into an overlay with this colormap by "Save Drawing". */
const SAVED_DRAWING_COLORMAP = 'roi_i256'

/** The overlays that were drawings, by their index. */
function drawnOverlays(nv: ExtendedNiivue): number[] {
  return nv.volumes.flatMap(({ colormap }, i) =>
    i > 0 && colormap?.toLowerCase() === SAVED_DRAWING_COLORMAP ? [i] : [],
  )
}

/** Whether the scene has a drawing, or one that was turned into an overlay. */
export function hasMask(nv: ExtendedNiivue | undefined): boolean {
  return !!nv && (!!nv.drawingVolume || drawnOverlays(nv).length > 0)
}

type Voxels = NonNullable<ExtendedNiivue['volumes'][number]['img']>

/** Tells masks apart by their voxels; 0 for an empty one. A part goes on from the `sum` before. */
export function checksum(voxels: Voxels, start = 0, end = voxels.length, sum = 0): number {
  // Most of a mask is empty, so its bytes are skipped four at a time.
  const words =
    voxels instanceof Uint8Array && voxels.byteOffset % 4 === 0
      ? new Uint32Array(voxels.buffer, voxels.byteOffset, voxels.length >> 2)
      : null
  for (let i = start; i < end; i++) {
    if (words && i % 4 === 0) {
      while (words[i >> 2] === 0 && i + 4 < end) {
        i += 4
      }
    }
    if (voxels[i]) {
      sum = (Math.imul(sum, 31) + Math.imul(i + 1, Number(voxels[i]))) | 0
    }
  }
  return sum
}

/** The open drawing and those that became overlays, empty ones too. */
export function maskSources(nv: ExtendedNiivue) {
  return [
    ...(nv.drawingVolume ? [{ volume: nv.drawingVolume, isDrawing: true, index: 0 }] : []),
    ...drawnOverlays(nv).map((index) => ({ volume: nv.volumes[index]!, isDrawing: false, index })),
  ].filter(({ volume }) => volume.img)
}
export type MaskSource = ReturnType<typeof maskSources>[number]

function masksOf(nv: ExtendedNiivue) {
  return maskSources(nv)
    .map(({ volume, isDrawing, index }) => ({
      option: { filename: '', isSaveDrawing: isDrawing, volumeByIndex: index },
      checksum: checksum(volume.img!),
    }))
    .filter(({ checksum }) => checksum !== 0)
}

/** One for each mask of the scene that is not empty. */
export function maskChecksums(nv: ExtendedNiivue): number[] {
  return masksOf(nv).map(({ checksum }) => checksum)
}

export interface MaskFile {
  name: string
  bytes: Uint8Array<ArrayBuffer>
  /** Of the voxels in the file, as `maskChecksums` has it. */
  checksum: number
}

export function imageName(nv: ExtendedNiivue): string {
  return (nv.volumes[0]?.name ?? '').split(/[/\\]/).pop() ?? ''
}

/** The `uri` that the host sent the image with, for a series that of its first file. */
export function sourceOf(nv: ExtendedNiivue | undefined): string | undefined {
  const uri: unknown = nv?.uri
  return (Array.isArray(uri) ? uri[0] : uri) as string | undefined
}

/** The file name of a mask by its place among those of the image. */
export function maskName(image: string, place: number): string {
  const base = image.replace(/(\.nii)?\.gz$|\.[^.]+$/i, '') || 'image'
  return `${base}_mask${place > 0 ? place + 1 : ''}.nii.gz`
}

/** The masks as NIfTI files on the voxel grid of the image, named after it. */
export async function maskFiles(nv: ExtendedNiivue): Promise<MaskFile[]> {
  const image = imageName(nv)
  // All start before the first is awaited, so they hold the voxels of this moment.
  const files = await Promise.all(
    masksOf(nv).map(async ({ option, checksum }, i) => {
      const nifti = await nv.saveVolume(option)
      if (!(nifti instanceof Uint8Array)) {
        throw new Error('The mask could not be written')
      }
      const gzip = new Response(new Uint8Array(nifti)).body!.pipeThrough(
        new CompressionStream('gzip'),
      )
      return {
        name: maskName(image, i),
        bytes: new Uint8Array(await new Response(gzip).arrayBuffer()),
        checksum,
      }
    }),
  )
  if (files.length === 0) {
    throw new Error('The mask is empty')
  }
  return files
}
