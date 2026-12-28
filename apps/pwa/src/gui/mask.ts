import type { ExtendedNiivue } from '@niivue/react'

/** FreeBrowse turns a drawing into a volume with this colormap when the user saves it. */
const SAVED_DRAWING_COLORMAP = 'roi_i256'

function savedDrawingIndex(nv: ExtendedNiivue): number {
  const colormaps = nv.volumes.map(({ colormap }) => colormap?.toLowerCase())
  return colormaps.lastIndexOf(SAVED_DRAWING_COLORMAP)
}

/** Whether the scene has a drawing, or one that was turned into an overlay. */
export function hasMask(nv: ExtendedNiivue | undefined): boolean {
  return !!nv && (!!nv.drawingVolume || savedDrawingIndex(nv) > 0)
}

/** The mask of the scene as a NIfTI file on the voxel grid of the image, named after it. */
export async function maskFile(
  nv: ExtendedNiivue,
): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer> }> {
  const nifti = await nv.saveVolume(
    nv.drawingVolume
      ? { filename: '', isSaveDrawing: true, volumeByIndex: 0 }
      : { filename: '', volumeByIndex: savedDrawingIndex(nv) },
  )
  if (!(nifti instanceof Uint8Array)) {
    throw new Error('The scene has no mask to save')
  }
  const image = (nv.volumes[0]?.name ?? '').split(/[/\\]/).pop()
  const base = image?.replace(/(\.nii)?\.gz$|\.[^.]+$/i, '') || 'image'
  const gzip = new Response(new Uint8Array(nifti)).body!.pipeThrough(new CompressionStream('gzip'))
  return {
    name: `${base}_mask.nii.gz`,
    bytes: new Uint8Array(await new Response(gzip).arrayBuffer()),
  }
}

/** Tells two masks apart; 0 without one, or while it is empty. */
export function maskChecksum(nv: ExtendedNiivue): number {
  const index = savedDrawingIndex(nv)
  const voxels = nv.drawingVolume?.img ?? (index > 0 ? nv.volumes[index]?.img : undefined)
  let sum = 0
  if (voxels) {
    for (let i = 0; i < voxels.length; i++) {
      if (voxels[i]) {
        sum = (Math.imul(sum, 31) + Math.imul(i + 1, Number(voxels[i]))) | 0
      }
    }
  }
  return sum
}
