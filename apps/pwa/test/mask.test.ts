import { gunzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import type { ExtendedNiivue } from '@niivue/react'
import { hasMask, maskChecksum, maskFile } from '../src/gui/mask'

const viewer = (parts: object) =>
  ({
    drawingVolume: null,
    volumes: [{ name: 'data/sub-01.T1w.nii.gz', colormap: 'gray' }],
    saveVolume: vi.fn(async () => Uint8Array.from([1, 2, 3])),
    ...parts,
  }) as unknown as ExtendedNiivue & { saveVolume: ReturnType<typeof vi.fn> }

describe('mask of a scene', () => {
  it('saves the open drawing next to the name of the image', async () => {
    const nv = viewer({ drawingVolume: {} })
    expect(hasMask(nv)).toBe(true)
    const { name, bytes } = await maskFile(nv)
    expect(name).toBe('sub-01.T1w_mask.nii.gz')
    expect([...gunzipSync(bytes)]).toEqual([1, 2, 3])
    expect(nv.saveVolume).toHaveBeenCalledWith(expect.objectContaining({ isSaveDrawing: true }))
  })

  it('finds a drawing that became an overlay', async () => {
    const nv = viewer({
      volumes: [
        { name: 'a.mgz', colormap: 'gray' },
        { name: 'drawing.nii', colormap: 'ROI_i256' },
      ],
    })
    expect(hasMask(nv)).toBe(true)
    expect((await maskFile(nv)).name).toBe('a_mask.nii.gz')
    expect(nv.saveVolume).toHaveBeenCalledWith({ filename: '', volumeByIndex: 1 })
  })

  it('has none in a scene without a drawing', () => {
    expect(hasMask(viewer({}))).toBe(false)
    expect(hasMask(undefined)).toBe(false)
  })

  it('changes its checksum with every edit, and has none while empty', () => {
    const sums = [
      [0, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
      [0, 2, 0],
    ].map((img) => maskChecksum(viewer({ drawingVolume: { img: Uint8Array.from(img) } })))
    expect(sums[0]).toBe(0)
    expect(maskChecksum(viewer({}))).toBe(0)
    expect(new Set(sums).size).toBe(4)
  })
})
