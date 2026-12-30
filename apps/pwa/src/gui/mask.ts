import type { ExtendedNiivue } from '@niivue/react'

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

/** Tells masks apart by their voxels; 0 for an empty one. */
function checksum(voxels: ArrayLike<number | bigint> | null | undefined): number {
  let sum = 0
  for (let i = 0; i < (voxels?.length ?? 0); i++) {
    if (voxels![i]) {
      sum = (Math.imul(sum, 31) + Math.imul(i + 1, Number(voxels![i]))) | 0
    }
  }
  return sum
}

function masksOf(nv: ExtendedNiivue) {
  const options = [
    ...(nv.drawingVolume ? [{ filename: '', isSaveDrawing: true, volumeByIndex: 0 }] : []),
    ...drawnOverlays(nv).map((volumeByIndex) => ({ filename: '', volumeByIndex })),
  ]
  return options
    .map((option) => {
      const volume = 'isSaveDrawing' in option ? nv.drawingVolume : nv.volumes[option.volumeByIndex]
      return { option, checksum: checksum(volume?.img) }
    })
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

/** The masks as NIfTI files on the voxel grid of the image, named after it. */
export async function maskFiles(nv: ExtendedNiivue): Promise<MaskFile[]> {
  const image = (nv.volumes[0]?.name ?? '').split(/[/\\]/).pop()
  const base = image?.replace(/(\.nii)?\.gz$|\.[^.]+$/i, '') || 'image'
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
        name: `${base}_mask${i > 0 ? i + 1 : ''}.nii.gz`,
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
