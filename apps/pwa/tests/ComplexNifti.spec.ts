import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { BASE_URL, waitForImageLoad } from './utils'

interface ComplexNiftiSpec {
  name: string
  dims: number[]
  pixdim: number[]
  /** NIfTI-MRS: intent_name plus an ecode 44 JSON header extension. */
  mrs?: { intent: string; json: string }
}

/** Build a complex64 (datatype 32) NIfTI-1 in the page and load it. */
async function loadComplexNifti(page: Page, spec: ComplexNiftiSpec) {
  await page.evaluate(({ name, dims, pixdim, mrs }) => {
    const ext = mrs ? new TextEncoder().encode(mrs.json) : null
    const extSize = ext ? Math.ceil((ext.length + 8) / 16) * 16 : 0
    const voxOffset = 352 + extSize
    const nVox = dims.reduce((a, b) => a * b, 1)
    const buffer = new ArrayBuffer(voxOffset + nVox * 8)
    const dv = new DataView(buffer)
    dv.setInt32(0, 348, true)
    dv.setInt16(40, dims.length, true)
    for (let i = 1; i < 8; i++) dv.setInt16(40 + 2 * i, dims[i - 1] ?? 1, true)
    dv.setInt16(70, 32, true) // complex64
    dv.setInt16(72, 64, true)
    dv.setFloat32(76, 1, true)
    pixdim.forEach((p, i) => dv.setFloat32(80 + 4 * i, p, true))
    dv.setFloat32(108, voxOffset, true)
    dv.setFloat32(112, 1, true)
    dv.setInt16(254, 1, true) // sform_code
    dv.setFloat32(280, pixdim[0], true)
    dv.setFloat32(300, pixdim[1], true)
    dv.setFloat32(320, pixdim[2], true)
    const bytes = new Uint8Array(buffer)
    bytes.set(new TextEncoder().encode('n+1\0'), 344)
    if (mrs && ext) {
      bytes.set(new TextEncoder().encode(mrs.intent), 328)
      bytes[348] = 1
      dv.setInt32(352, extSize, true)
      dv.setInt32(356, 44, true)
      bytes.set(ext, 360)
    }
    // Real part: voxel index + 1. Imaginary part: a large constant that a
    // magnitude or the wrong component would show instead.
    const data = new Float32Array(buffer, voxOffset)
    for (let i = 0; i < nVox; i++) {
      data[2 * i] = i + 1
      data[2 * i + 1] = -1000
    }
    window.postMessage({ type: 'addImage', body: { data: buffer, uri: name } }, '*')
  }, spec)
  await waitForImageLoad(page)
}

test.describe('Complex NIfTI', () => {
  test('loads a plain complex64 NIfTI as its real part', async ({ page }) => {
    await page.goto(BASE_URL)
    await loadComplexNifti(page, { name: 'complex.nii', dims: [4, 4, 2], pixdim: [2, 2, 2] })

    const values = await page.evaluate(() => {
      const volume = (window as any).appProps.nvArray.value[0].volumes[0]
      return Array.from(volume.img as ArrayLike<number>)
    })
    expect(values).toEqual(Array.from({ length: 32 }, (_, i) => i + 1))
  })

  test('shows the voxel spectrum of a NIfTI-MRS file in the graph', async ({ page }) => {
    await page.goto(BASE_URL)
    await loadComplexNifti(page, {
      name: 'mrsi.nii',
      dims: [4, 4, 1, 64],
      pixdim: [4, 4, 10, 0.0005],
      mrs: {
        intent: 'mrs_v0_9',
        json: JSON.stringify({ SpectrometerFrequency: [123.2], ResonantNucleus: ['1H'] }),
      },
    })

    const signal = await page.evaluate(() => {
      const nv = (window as any).appProps.nvArray.value[0]
      const s = nv.signals[0]
      return { count: nv.signals.length, kind: s?.kind, attachedToId: s?.attachedToId, volumeId: nv.volumes[0].id }
    })
    expect(signal.count).toBe(1)
    expect(signal.kind).toBe('spectroscopy')
    expect(signal.attachedToId).toBe(signal.volumeId)

    // The graph is a strip right of the slices, then moves into the render tile.
    const canvasWidth = () => page.evaluate(() => document.querySelector('canvas')!.width)
    const withStrip = await canvasWidth()
    await page.evaluate(() => {
      const { nvArray } = (window as any).appProps
      nvArray.value[0].graphPosition = 'multiplanar'
      nvArray.value = [...nvArray.value]
    })
    await expect.poll(canvasWidth).toBeLessThan(withStrip)
  })
})
