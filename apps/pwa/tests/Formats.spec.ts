import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { BASE_URL, loadTestSurfImage, waitForImageLoad } from './utils'

/** Post in-page built bytes as an image and wait for the load. */
async function loadBytes(page: Page, name: string, build: string) {
  await page.evaluate(
    ({ name, build }) => {
      const data = new Function(`return (${build})()`)() as ArrayBuffer
      window.postMessage({ type: 'addImage', body: { data, uri: name } }, '*')
    },
    { name, build },
  )
  await waitForImageLoad(page)
}

/** Dims and voxel values of the first volume of the first canvas. */
async function firstVolume(page: Page) {
  return page.evaluate(() => {
    const volume = (window as any).appProps.nvArray.value[0].volumes[0]
    return { dims: Array.from(volume.hdr.dims).slice(0, 4), img: Array.from(volume.img as ArrayLike<number>) }
  })
}

// Two uncompressed 8-bit 4x3 pages; voxel value = page * 100 + index + 1.
const buildTiff = `() => {
  const w = 4, h = 3, pages = 2
  const ifdSize = 2 + 9 * 12 + 4
  const buf = new ArrayBuffer(8 + pages * (ifdSize + w * h))
  const dv = new DataView(buf)
  dv.setUint16(0, 0x4949, true)
  dv.setUint16(2, 42, true)
  dv.setUint32(4, 8, true)
  let off = 8
  for (let p = 0; p < pages; p++) {
    const dataOff = off + ifdSize
    const tags = [[256, 3, w], [257, 3, h], [258, 3, 8], [259, 3, 1], [262, 3, 1],
      [273, 4, dataOff], [277, 3, 1], [278, 3, h], [279, 4, w * h]]
    dv.setUint16(off, tags.length, true)
    tags.forEach(([tag, type, v], i) => {
      const e = off + 2 + i * 12
      dv.setUint16(e, tag, true)
      dv.setUint16(e + 2, type, true)
      dv.setUint32(e + 4, 1, true)
      if (type === 3) dv.setUint16(e + 8, v, true)
      else dv.setUint32(e + 8, v, true)
    })
    dv.setUint32(off + 2 + tags.length * 12, p < pages - 1 ? dataOff + w * h : 0, true)
    for (let i = 0; i < w * h; i++) dv.setUint8(dataOff + i, p * 100 + i + 1)
    off = dataOff + w * h
  }
  return buf
}`

// MRtrix 2x2x2 float32, voxel value = index + 1.
const buildMif = `() => {
  const head = 'mrtrix image\\ndim: 2,2,2\\nvox: 1,1,1\\nlayout: +0,+1,+2\\ndatatype: Float32LE\\nfile: . 256\\nEND\\n'
  const buf = new ArrayBuffer(256 + 8 * 4)
  new Uint8Array(buf).set(new TextEncoder().encode(head))
  const values = new Float32Array(buf, 256)
  for (let i = 0; i < 8; i++) values[i] = i + 1
  return buf
}`

// FreeSurfer 4x4x4 uint8 segmentation: Left-Hippocampus (17) and Right-Hippocampus (53) halves.
const buildAseg = `() => {
  const n = 4
  const buf = new ArrayBuffer(284 + n ** 3)
  const dv = new DataView(buf)
  ;[1, n, n, n, 1, 0].forEach((v, i) => dv.setInt32(4 * i, v))
  dv.setInt16(28, 1)
  ;[1, 1, 1, -1, 0, 0, 0, 0, -1, 0, 1, 0, 0, 0, 0].forEach((v, i) => dv.setFloat32(30 + 4 * i, v))
  for (let i = 0; i < n ** 3; i++) dv.setUint8(284 + i, i % n < n / 2 ? 17 : 53)
  return buf
}`

// The same volume, followed by its own color table (tag 1, version 2) naming ID 17.
const buildOwnTable = `() => {
  const volume = new Uint8Array((${buildAseg})())
  const name = 'My-Region'
  const tail = new DataView(new ArrayBuffer(20 + 4 * 6 + 1 + 4 * 6 + name.length + 1))
  let at = 20
  const int = (v) => { tail.setInt32(at, v); at += 4 }
  const text = (t) => { int(t.length + 1); for (const c of t + '\\0') tail.setUint8(at++, c.charCodeAt(0)) }
  int(1); int(-2); int(18); text(''); int(1)
  int(17); text(name); [200, 100, 50, 0].forEach(int)
  const out = new Uint8Array(volume.length + at)
  out.set(volume)
  out.set(new Uint8Array(tail.buffer, 0, at), volume.length)
  return out.buffer
}`

const addOverlay = (page: Page, uri: string, build: string) =>
  page.evaluate(
    ({ uri, build }) => {
      const data = new Function(`return (${build})()`)() as ArrayBuffer
      window.postMessage({ type: 'overlay', body: { data, uri, index: 0 } }, '*')
    },
    { uri, build },
  )

/** The colormap of each volume and the name its label table gives ID 17. */
const labelTables = (page: Page) =>
  page.evaluate(() =>
    (window as any).appProps.nvArray.value[0].volumes.map((v: any) => ({
      colormap: v.colormap,
      name: v.colormapLabel?.labels?.[17 - (v.colormapLabel.min ?? 0)] || undefined,
    })),
  )

test.describe('Volume formats', () => {
  test('shows FreeSurfer colors and structure names for aseg.mgz', async ({ page }) => {
    await page.goto(BASE_URL)
    await loadBytes(page, 'aseg.mgz', buildAseg)
    await expect(page.getByTestId('intensity-0')).toHaveText(/^(17 Left|53 Right)-Hippocampus$/)
    const volume = await page.evaluate(() => {
      const [{ colormap }] = (window as any).appProps.nvArray.value[0].volumes
      return colormap
    })
    expect(volume).toBe('freesurfer')
  })

  test('keeps the FreeSurfer colors of a segmentation added as an overlay', async ({ page }) => {
    await page.goto(BASE_URL)
    await loadBytes(page, 'stack.tif', buildTiff)
    await page.evaluate((build) => {
      const data = new Function(`return (${build})()`)() as ArrayBuffer
      window.postMessage({ type: 'overlay', body: { data, uri: 'aseg.mgz', index: 0 } }, '*')
    }, buildAseg)
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).appProps.nvArray.value[0].volumes[1]?.colormap),
      )
      .toBe('freesurfer')
  })

  test('gives no FreeSurfer names to a segmentation with IDs outside its table', async ({ page }) => {
    await page.goto(BASE_URL)
    const build = buildAseg.replace('? 17 :', '? 90 :')
    await loadBytes(page, 'aseg.mgz', build)
    await expect(page.getByTestId('intensity-0')).toHaveText(/^(90|53)$/)
    await addOverlay(page, 'aseg.mgz', build)
    await expect.poll(() => labelTables(page)).toEqual([
      { colormap: 'Random', name: undefined },
      { colormap: 'Random', name: undefined },
    ])
    await page.keyboard.press('s')
    await expect(page.locator('select').filter({ hasText: 'symmetric' }).first()).toHaveValue('Random')
  })

  test('shows the color table an MGZ carries, also as an overlay', async ({ page }) => {
    await page.goto(BASE_URL)
    await loadBytes(page, 'parcels.mgz', buildOwnTable)
    await addOverlay(page, 'parcels.mgz', buildOwnTable)
    await expect.poll(() => labelTables(page)).toEqual([
      { colormap: 'Random', name: 'My-Region' },
      { colormap: 'Random', name: 'My-Region' },
    ])
  })

  test('loads a multi-page TIFF as a volume, one slice per page', async ({ page }) => {
    await page.goto(BASE_URL)
    await loadBytes(page, 'stack.tif', buildTiff)
    const { dims, img } = await firstVolume(page)
    expect(dims).toEqual([3, 4, 3, 2])
    expect(img).toEqual([
      ...Array.from({ length: 12 }, (_, i) => i + 1),
      ...Array.from({ length: 12 }, (_, i) => i + 101),
    ])
  })

  test('loads a TIFF with an upper-case extension', async ({ page }) => {
    await page.goto(BASE_URL)
    await loadBytes(page, 'STACK.TIF', buildTiff)
    const { dims } = await firstVolume(page)
    expect(dims).toEqual([3, 4, 3, 2])
  })

  test('loads an MRtrix .mif sent as bytes', async ({ page }) => {
    await page.goto(BASE_URL)
    await loadBytes(page, 'image.mif', buildMif)
    const { dims, img } = await firstVolume(page)
    expect(dims).toEqual([3, 2, 2, 2])
    expect(img).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })
})

test.describe('Mesh layer formats', () => {
  test('adds a FreeSurfer .annot parcellation as a labelled mesh layer', async ({ page }) => {
    await page.goto(BASE_URL)
    await loadTestSurfImage(page)
    const nVertices = await page.evaluate(() => {
      const mesh = (window as any).appProps.nvArray.value[0].meshes[0]
      return mesh.positions.length / 3
    })
    await page.evaluate((nVertices) => {
      // Big-endian annot: per-vertex label = packed RGB, then a version -2 color table.
      const names = ['unknown', 'front', 'back']
      const colors = [[25, 5, 25], [220, 20, 10], [20, 30, 140]]
      const bytes: number[] = []
      const i32 = (x: number) => bytes.push((x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255)
      const str = (s: string) => {
        const b = new TextEncoder().encode(s + '\0')
        i32(b.length)
        bytes.push(...b)
      }
      i32(nVertices)
      for (let i = 0; i < nVertices; i++) {
        const [r, g, b] = colors[i < nVertices / 2 ? 1 : 2]
        i32(i)
        i32(r + g * 256 + b * 65536)
      }
      i32(1)
      i32(-2)
      i32(names.length)
      str('test.ctab')
      i32(names.length)
      names.forEach((name, k) => {
        i32(k)
        str(name)
        colors[k].forEach(i32)
        i32(0)
      })
      const data = new Uint8Array(bytes).buffer
      window.postMessage({ type: 'addMeshOverlay', body: { index: 0, data, uri: 'lh.test.annot' } }, '*')
    }, nVertices)

    await expect
      .poll(() =>
        page.evaluate(() => {
          const layer = (window as any).appProps.nvArray.value[0].meshes[0].layers?.[0]
          return layer?.colormapLabel?.labels ?? null
        }),
      )
      .toEqual(['unknown', 'front', 'back'])
  })

  test('adds several FreeSurfer .label files dropped on a surface as one layer', async ({ page }) => {
    await page.goto(BASE_URL)
    await loadTestSurfImage(page)
    await page.evaluate(() => {
      const label = (name: string, first: number) => {
        const rows = Array.from({ length: 100 }, (_, i) => `${first + i} 0 0 0 0.5`)
        return new File([['#!ascii label', rows.length, ...rows, ''].join('\n')], name)
      }
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(label('lh.BA1.label', 0))
      dataTransfer.items.add(label('lh.V1.label', 100))
      document
        .querySelector('canvas')!
        .dispatchEvent(new DragEvent('drop', { bubbles: true, shiftKey: true, dataTransfer }))
    })

    await expect
      .poll(() =>
        page.evaluate(() => {
          const { layers } = (window as any).appProps.nvArray.value[0].meshes[0]
          return layers.map((layer: any) => layer.colormapLabel?.labels)
        }),
      )
      .toEqual([['', 'BA1', 'V1']])
  })
})
