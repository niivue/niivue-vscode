import type { ExtendedNiivue } from '../events'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { hasMask, maskChecksums, maskFiles } from '../gui/mask'

const image = { name: 'data/sub-01.T1w.nii.gz', colormap: 'gray', img: [7, 7, 7] }
const drawn = (...img: number[]) => ({ img: Uint8Array.from(img) })
const viewer = (parts: object) =>
  ({
    drawingVolume: null,
    volumes: [image],
    saveVolume: vi.fn(async ({ volumeByIndex }) => Uint8Array.of(volumeByIndex)),
    ...parts,
  }) as unknown as ExtendedNiivue

describe('masks of a scene', () => {
  it('has none without a drawing', () => {
    expect(hasMask(viewer({}))).toBe(false)
    expect(hasMask(undefined)).toBe(false)
    expect(maskChecksums(viewer({}))).toEqual([])
  })

  it('saves the open drawing and those that became overlays, named after the image', async () => {
    const nv = viewer({
      drawingVolume: drawn(0, 1, 0),
      volumes: [image, { ...drawn(1, 0, 0), colormap: 'ROI_i256' }, { ...image, colormap: 'hot' }],
    })
    expect(hasMask(nv)).toBe(true)
    const files = await maskFiles(nv)
    expect(files.map(({ name }) => name)).toEqual([
      'sub-01.T1w_mask.nii.gz',
      'sub-01.T1w_mask2.nii.gz',
    ])
    expect(files.map(({ bytes }) => [...gunzipSync(bytes)])).toEqual([[0], [1]])
    expect(nv.saveVolume).toHaveBeenCalledWith(expect.objectContaining({ isSaveDrawing: true }))
    expect(files.map(({ checksum }) => checksum)).toEqual(maskChecksums(nv))
  })

  it('tells every edit apart and leaves out empty masks', async () => {
    const sums = [drawn(0, 1, 0), drawn(0, 0, 1), drawn(0, 2, 0)].flatMap((drawingVolume) =>
      maskChecksums(viewer({ drawingVolume })),
    )
    expect(new Set(sums).size).toBe(3)
    const late = [128, 1].map((value) => drawn(...Array(11).fill(0), value, 0, 0))
    const lateSums = late.map((drawingVolume) => maskChecksums(viewer({ drawingVolume })))
    expect(lateSums).toEqual([[1536], [12]])
    const empty = viewer({ drawingVolume: drawn(0, 0, 0) })
    expect(maskChecksums(empty)).toEqual([])
    await expect(maskFiles(empty)).rejects.toThrow('empty')
  })
})
