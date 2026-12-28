import type { Page } from '@playwright/test'
import { readFile } from 'fs/promises'
import { expect, test } from './fixtures'
import { BASE_URL, loadTestImage, waitForImageLoad } from './utils'

/**
 * End-to-end proof for the `.nvd` import/export round-trip on the PWA - the
 * renderer round-trip the unit tests cannot cover (jsdom has no WebGL): export
 * the live scene to an `.nvd` and re-import it by dropping the file.
 *
 * As of the NiiVue v1.0 migration the `.nvd` payload is CBOR (the bytes from
 * `nv.serializeDocument()`), not JSON, so this asserts on bytes and the
 * round-trip rather than the old `encodedImageBlobs` JSON shape.
 */

// Load one image, export the active canvas via NVDocument > Save, and return the
// downloaded `.nvd` file's bytes.
async function exportScene(page: Page): Promise<number[]> {
  await page.goto(BASE_URL)
  await loadTestImage(page)
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'NVDocument' }).click()
  await page.getByText('Save', { exact: true }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/\.nvd$/)
  const path = await download.path()
  expect(path).toBeTruthy()
  return Array.from(await readFile(path as string))
}

// Drop a file onto the app's ImageDrop region, like a user would.
async function dropFile(page: Page, bytes: number[], name: string) {
  await page.evaluate(
    ({ bytes, name }) => {
      const file = new File([new Uint8Array(bytes)], name, { type: 'application/octet-stream' })
      const dt = new DataTransfer()
      dt.items.add(file)
      const target = document.querySelector('[data-testid="image-drop"]') as HTMLElement
      if (!target) throw new Error('ImageDrop root not found')
      target.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true }))
      target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true }))
    },
    { bytes, name },
  )
}

// Canvases, volumes in the first canvas, and its load error.
async function sceneState(page: Page) {
  return page.evaluate(() => {
    const arr = (
      window as { appProps?: { nvArray: { value: { volumes?: unknown[]; loadError?: string }[] } } }
    ).appProps?.nvArray.value
    return {
      canvases: arr?.length ?? 0,
      volumes: arr?.[0]?.volumes?.length ?? 0,
      loadError: arr?.[0]?.loadError ?? '',
    }
  })
}

test.describe('NVDocument (.nvd) import/export', () => {
  test('Save Scene exports a non-empty CBOR .nvd; the facade getDocument agrees', async ({ page }) => {
    await page.goto(BASE_URL)
    await loadTestImage(page)

    // Export via the protocol facade over real WebGL: getDocument returns the
    // CBOR document bytes (with the loaded volume embedded).
    const facadeBytes = await page.evaluate(async () => {
      const doc = await (window as { viewerClient: { getDocument: () => Promise<Uint8Array> } })
        .viewerClient.getDocument()
      return doc?.byteLength ?? 0
    })
    expect(facadeBytes).toBeGreaterThan(0)

    // Export via the UI (NVDocument > Save) downloads the same CBOR bytes -
    // binary, not JSON.
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'NVDocument' }).click()
    await page.getByText('Save', { exact: true }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toMatch(/\.nvd$/)
    const bytes = await readFile((await download.path()) as string)
    expect(bytes.byteLength).toBeGreaterThan(0)
    // CBOR, not JSON: the payload must not begin with a JSON object/array.
    expect(bytes[0]).not.toBe('{'.charCodeAt(0))
    expect(bytes[0]).not.toBe('['.charCodeAt(0))
  })

  test('dropping an exported .nvd re-imports the scene', async ({ page }) => {
    const nvdBytes = await exportScene(page)

    // Fresh app (home screen, no canvases), then drop the .nvd.
    await page.goto(BASE_URL)
    await page.waitForLoadState('networkidle')
    await dropFile(page, nvdBytes, 'scene.nvd')
    await waitForImageLoad(page)

    // The imported document should reconstruct one canvas holding the volume.
    const state = await sceneState(page)
    expect(state.canvases).toBe(1)
    expect(state.volumes).toBeGreaterThan(0)
  })

  test("Save as JSON writes NiiVue's JSON document, which re-imports the scene", async ({
    page,
  }) => {
    await page.goto(BASE_URL)
    await loadTestImage(page)
    const downloadPromise = page.waitForEvent('download')
    await page.getByTestId('menu-item-dropdown-NVDocument').click()
    await page.getByText('Save as JSON', { exact: true }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toMatch(/\.nvd\.json$/)
    const json = await readFile((await download.path()) as string)
    const doc = JSON.parse(json.toString('utf8'))
    expect(doc.layout).toBeTruthy()
    // The embedded volume uses NiiVue's typed-array tags.
    expect(json.toString('utf8')).toContain('"$ta"')

    await page.goto(BASE_URL)
    await page.waitForLoadState('networkidle')
    await dropFile(page, Array.from(json), 'scene.nvd.json')
    await waitForImageLoad(page)

    expect(await sceneState(page)).toEqual({ canvases: 1, volumes: 1, loadError: '' })
  })

  test('a scene keeps its view and settings', async ({ page }) => {
    await page.goto(BASE_URL)
    await loadTestImage(page)
    const saved = {
      sliceType: 1,
      showRender: 0,
      crosshairWidth: 3,
      isRadiological: true,
      isColorbarVisible: true,
      volumeIsNearestInterpolation: true,
    }
    const bytes = await page.evaluate((saved) => {
      const nv = (window as any).appProps.nvArray.value[0]
      Object.assign(nv, saved)
      return Array.from(nv.serializeDocument() as Uint8Array)
    }, saved)
    const settingsOfTiles = () =>
      page.evaluate(
        (names) =>
          (window as any).appProps.nvArray.value.map((nv: any) =>
            Object.fromEntries(names.map((name) => [name, nv[name]])),
          ),
        Object.keys(saved),
      )

    await page.goto(BASE_URL)
    await loadTestImage(page)
    await dropFile(page, bytes, 'scene.nvd')
    await waitForImageLoad(page)

    // The image that was open takes the settings, but keeps its own 3D tile and line width.
    const shared = { ...saved, showRender: 2, crosshairWidth: 1 }
    await expect.poll(settingsOfTiles).toEqual([shared, saved])

    // The file omits what is at NiiVue's default: that wins over the app's settings too.
    const plain = { volumes: [{ url: `${BASE_URL}lesion.nii.gz` }] }
    await dropFile(page, Array.from(Buffer.from(JSON.stringify(plain))), 'plain.nvd.json')
    await waitForImageLoad(page)
    const defaults = {
      sliceType: 3,
      showRender: 2,
      crosshairWidth: 2,
      isRadiological: false,
      isColorbarVisible: false,
      volumeIsNearestInterpolation: false,
    }
    await expect.poll(async () => (await settingsOfTiles())[2]).toEqual(defaults)

    // What a script sets on one instance stays and applies to all tiles.
    const scripted = { sliceType: 0, isRadiological: true, isColorbarVisible: true }
    await page.evaluate((scripted) => {
      Object.assign((window as any).appProps.nvArray.value[1], scripted)
    }, scripted)
    await expect
      .poll(settingsOfTiles)
      .toEqual([shared, saved, defaults].map((own) => ({
        ...defaults,
        showRender: own.showRender,
        crosshairWidth: own.crosshairWidth,
        ...scripted,
      })))
  })

  test('a hand-written JSON scene that links its volume by URL loads', async ({ page }) => {
    await page.goto(BASE_URL)
    await page.waitForLoadState('networkidle')
    const doc = { volumes: [{ url: `${BASE_URL}lesion.nii.gz`, colormap: 'hot' }] }

    await dropFile(page, Array.from(Buffer.from(JSON.stringify(doc))), 'linked.nvd.json')
    await waitForImageLoad(page)

    expect(await sceneState(page)).toEqual({ canvases: 1, volumes: 1, loadError: '' })
  })
})

test.describe('NVDocument (.nvd) opened like an image', () => {
  // A JSON scene document that links the test volume by a relative URL.
  const serveLinkedScene = (page: Page) =>
    page.route('**/linked-scene.nvd.json', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ volumes: [{ url: 'lesion.nii.gz', colormap: 'hot' }] }),
      }),
    )

  test('an addImage message with only a document URL opens the scene', async ({ page }) => {
    await serveLinkedScene(page)
    await page.goto(BASE_URL)
    await page.waitForLoadState('networkidle')

    // How VS Code sends a file it can serve to the webview.
    await page.evaluate(
      (uri) => window.postMessage({ type: 'addImage', body: { data: '', uri } }, '*'),
      `${BASE_URL}linked-scene.nvd.json`,
    )
    await waitForImageLoad(page)

    expect(await sceneState(page)).toEqual({ canvases: 1, volumes: 1, loadError: '' })
  })

  test('the images URL parameter opens a scene document', async ({ page }) => {
    await serveLinkedScene(page)

    await page.goto(`${BASE_URL}?images=${encodeURIComponent(`${BASE_URL}linked-scene.nvd.json`)}`)
    await page.waitForFunction(() => ((window as any).__niivue?.loadedCount ?? 0) > 0)

    expect(await sceneState(page)).toEqual({ canvases: 1, volumes: 1, loadError: '' })
  })

  test('NVDocument > Load opens the picked document in a new tile', async ({ page }) => {
    const nvdBytes = await exportScene(page)

    const chooser = page.waitForEvent('filechooser')
    await page.getByTestId('menu-item-dropdown-NVDocument').click()
    await page.getByText('Load', { exact: true }).click()
    await (
      await chooser
    ).setFiles({
      name: 'scene.nvd',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(nvdBytes),
    })
    await waitForImageLoad(page)

    expect(await sceneState(page)).toMatchObject({ canvases: 2, loadError: '' })
  })

  test('dropping a document on a tile opens it in a new tile', async ({ page }) => {
    const nvdBytes = await exportScene(page)

    await page.evaluate((bytes) => {
      const dt = new DataTransfer()
      dt.items.add(new File([new Uint8Array(bytes)], 'scene.nvd'))
      const canvas = document.querySelector('canvas')
      if (!canvas) throw new Error('no canvas')
      canvas.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true }))
      canvas.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true }))
    }, nvdBytes)
    await waitForImageLoad(page)

    const tiles = await page.evaluate(() =>
      (window as any).appProps.nvArray.value.map((nv: any) => ({
        volumes: nv.volumes.length,
        loadError: nv.loadError,
      })),
    )
    expect(tiles).toEqual([
      { volumes: 1, loadError: '' },
      { volumes: 1, loadError: '' },
    ])
  })
})
