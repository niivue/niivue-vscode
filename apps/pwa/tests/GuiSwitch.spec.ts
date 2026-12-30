import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { expect, test } from './fixtures'
import { BASE_URL, waitForImageLoad } from './utils'

/** FreeBrowse, an experimental entry in the menu, and the way back. `?gui=` adds a toolbar for developers. */
const openMenu = async (page: Page) => {
  await page.getByTestId('menu-overflow').click()
  await page.getByTestId('menu-overflow-group-Experimental').click()
}

const isIdle = (page: Page) =>
  expect(page.getByTestId(/^gui-(niivue|freebrowse)$/)).toHaveAttribute('data-busy', 'false')

const change = async (page: Page, gui: 'niivue' | 'freebrowse') => {
  if (gui === 'niivue') {
    await page.getByTestId('gui-back').click()
  } else {
    await openMenu(page)
    await page.getByRole('button', { name: 'FreeBrowse' }).click()
  }
  await expect(page.getByTestId(`gui-${gui}`)).toBeVisible()
  await isIdle(page)
}

for (const [size, width] of Object.entries({ wide: 1400, narrow: 360 })) {
  test(`the menu opens FreeBrowse in a ${size} window, and nothing loads before`, async ({
    page,
  }) => {
    const loaded: string[] = []
    page.on('request', (request) => loaded.push(new URL(request.url()).pathname))
    const isLoaded = (name: string) => loaded.some((path) => path.includes(name))
    await page.setViewportSize({ width, height: 700 })
    await page.goto(`${BASE_URL}?images=${BASE_URL}lesion.nii.gz`)
    await waitForImageLoad(page)
    await openMenu(page)
    expect([isLoaded('GuiHost'), isLoaded('freeBrowse')]).toEqual([false, false])
    await expect(page.getByTestId('gui-controls')).toHaveCount(0)

    await page.getByRole('button', { name: 'FreeBrowse' }).click()
    await expect(page.getByTestId('gui-freebrowse').locator('canvas')).toHaveCount(1)
    expect([isLoaded('GuiHost'), isLoaded('freeBrowse')]).toEqual([true, true])
    await expect(page.getByText('Load images to see coordinates')).toHaveCount(0)
    await change(page, 'niivue')
    await expect(page.getByTestId('image-drop').locator('canvas')).toHaveCount(1)
    await expect(page.getByTestId('gui-controls')).toHaveCount(0)
    await change(page, 'freebrowse')
  })
}

test('says so when FreeBrowse cannot be loaded, and keeps the image', async ({ page }) => {
  await page.route('**/*reeBrowse*', (route) => route.abort())
  await page.goto(`${BASE_URL}?images=${BASE_URL}lesion.nii.gz`)
  await waitForImageLoad(page)
  await openMenu(page)
  await page.getByRole('button', { name: 'FreeBrowse' }).click()
  await expect(page.getByTestId('gui-switch-status')).toContainText('could not be opened')
  await expect(page.getByTestId('image-drop').locator('canvas')).toHaveCount(1)
})

test('returns to NiiVue with the image when FreeBrowse gets no WebGL2', async ({ page }) => {
  await page.goto(`${BASE_URL}?images=${BASE_URL}lesion.nii.gz`)
  await waitForImageLoad(page)
  await page.evaluate(() => {
    const { getContext } = HTMLCanvasElement.prototype
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: any[]) {
      const isRefused = args[0] === 'webgl2' && !!this.closest('[data-testid="gui-freebrowse"]')
      return isRefused ? null : (getContext as any).apply(this, args)
    } as typeof getContext
  })
  await openMenu(page)
  await page.getByRole('button', { name: 'FreeBrowse' }).click()
  await expect(page.getByTestId('gui-host-status')).toContainText('could not be opened')
  await isIdle(page)
  await expect(page.getByTestId('image-drop').locator('canvas')).toHaveCount(1)
  expect(await scene(page)).toMatchObject([{ isOnPage: true }])
  await expect(page.getByTestId('gui-host-status')).toHaveCount(0, { timeout: 12_000 })
})

function scene(page: Page) {
  return page.evaluate(() =>
    ((window as any).scenes ?? (window as any).appProps.nvArray.value).map((nv: any) => ({
      isOnPage: !!nv.canvas?.isConnected && !!nv.view,
      colormap: nv.volumes[0]?.colormap,
      calMax: nv.volumes[0]?.calMax,
      sliceType: nv.sliceType,
    })),
  )
}

function sceneNames(page: Page): Promise<string[]> {
  return page.evaluate(async () =>
    (await (window as any).viewerClient.describeScenes()).map(({ scene }: any) => scene),
  )
}

test('the scene survives the change to FreeBrowse and back', async ({ page }) => {
  await page.goto(`${BASE_URL}?gui=niivue`)
  await isIdle(page)
  for (const name of ['lesion.nii.gz', 'pcasl.nii.gz']) {
    const uri = BASE_URL + name
    await page.evaluate(
      (uri) => window.postMessage({ type: 'addImage', body: { data: '', uri } }, '*'),
      uri,
    )
    await waitForImageLoad(page)
  }
  await page.evaluate(() =>
    (window as any).appProps.nvArray.value[0].setVolume(0, { colormap: 'Hot', calMax: 2 }),
  )
  const before = await scene(page)
  const names = await sceneNames(page)
  // The app's list is empty while the other GUI has the scenes.
  await page.evaluate(() => {
    const w = window as any
    w.scenes = [...w.appProps.nvArray.value]
  })

  await change(page, 'freebrowse')
  await expect(page.getByTestId('gui-freebrowse').locator('canvas')).toHaveCount(1)
  await expect.poll(async () => (await scene(page))[0].isOnPage).toBe(true)
  expect((await scene(page))[1].isOnPage).toBe(false)
  await isIdle(page)
  expect(await sceneNames(page)).toEqual([names[0]])
  await page.getByRole('radio', { name: 'Coronal' }).click()

  await change(page, 'niivue')
  await expect(page.getByTestId('image-drop').locator('canvas')).toHaveCount(2)
  await expect.poll(async () => (await scene(page)).every((nv: any) => nv.isOnPage)).toBe(true)
  expect(
    await page.evaluate(() => {
      const w = window as any
      return w.scenes.every((nv: any, i: number) => nv === w.appProps.nvArray.value[i])
    }),
  ).toBe(true)
  await isIdle(page)
  expect(await sceneNames(page)).toEqual(names)
  const [first, second] = await scene(page)
  expect(first).toMatchObject({ colormap: 'Hot', calMax: 2, sliceType: 1 })
  expect(second).toMatchObject({ ...before[1], sliceType: 1 })
})

test('a drawing of FreeBrowse survives the change and can be continued', async ({ page }) => {
  await page.goto(`${BASE_URL}?gui=freebrowse&images=${BASE_URL}lesion.nii.gz`)
  const canvas = page.getByTestId('gui-freebrowse').locator('canvas')
  await expect(canvas).toHaveCount(1)
  const tool = page.locator('select', { has: page.locator('option[value=wand]') })
  /** Read while the app's GUI is shown, as the app has no scene otherwise. */
  const drawn = () =>
    page.evaluate(
      () => (window as any).appProps.nvArray.value[0].drawingVolume.img.filter(Boolean).length,
    )
  const stroke = async (dy: number) => {
    const box = (await page.locator('canvas').first().boundingBox())!
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2 + dy]
    await page.mouse.move(x - 40, y)
    await page.mouse.down()
    await page.mouse.move(x + 40, y, { steps: 8 })
    await page.mouse.up()
  }
  const leaveIsBlocked = () =>
    page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))

  await page.getByRole('radio', { name: 'Axial' }).click()
  await page.getByRole('button', { name: 'Create empty drawing layer' }).click()
  await tool.selectOption('pen')
  await stroke(0)
  await change(page, 'niivue')
  const first = await drawn()
  expect(first).toBeGreaterThan(0)
  await stroke(30)
  expect(await drawn()).toBe(first)

  await change(page, 'freebrowse')
  await page.getByRole('tab').last().click()
  await expect(page.getByRole('button', { name: 'Save Drawing' })).toBeVisible()
  await expect(tool).toHaveValue('pen')
  await stroke(60)
  expect(await leaveIsBlocked()).toBe(true)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save mask to file' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('lesion_mask.nii.gz')
  const mask = gunzipSync(await readFile(await file.path()))
  await isIdle(page)
  expect(await leaveIsBlocked()).toBe(false)

  await change(page, 'niivue')
  const both = await drawn()
  expect(both).toBeGreaterThan(first)
  // Behind the header, whose voxel offset is a float at byte 108.
  expect(mask.subarray(mask.readFloatLE(108)).filter(Boolean)).toHaveLength(both)
})

test('a file is not added to an image that took the place of the one named', async ({ page }) => {
  await page.goto(`${BASE_URL}?gui=freebrowse&images=${BASE_URL}lesion.nii.gz`)
  await expect(page.getByTestId('gui-freebrowse').locator('canvas')).toHaveCount(1)
  await isIdle(page)
  let release = () => {}
  const isReplaced = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/download?id=1', async (route) => {
    await isReplaced
    await route.fulfill({ response: await page.request.fetch(BASE_URL + 'lesion.nii.gz') })
  })
  const [scene] = await sceneNames(page)
  const added = page.evaluate(
    ([scene, url]) =>
      (window as any).viewerClient
        .openFiles([{ name: 'mask.nii.gz', url }], { add: true, scene })
        .then(String, String),
    [scene, BASE_URL + 'download?id=1'],
  )
  await page.evaluate(
    (url) => (window as any).viewerClient.openFiles([{ name: 'pcasl.nii.gz', url }]),
    BASE_URL + 'pcasl.nii.gz',
  )
  release()
  expect(await added).toContain('no scene')
  const names = await page.evaluate(async () =>
    (await (window as any).viewerClient.describeScenes())[0].volumes.map(({ name }: any) => name),
  )
  expect(names).toHaveLength(1)
  expect(names[0]).toContain('pcasl')
})

test('every mask is kept apart by scene and layer until it is saved', async ({ page }) => {
  const images = ['lesion.nii.gz', 'pcasl.nii.gz'].map((name) => BASE_URL + name).join(',')
  await page.goto(`${BASE_URL}?gui=freebrowse&images=${images}`)
  const canvas = page.getByTestId('gui-freebrowse').locator('canvas')
  const create = page.getByRole('button', { name: 'Create empty drawing layer' })
  const draw = async (dy: number) => {
    await create.click()
    await page.locator('select', { has: page.locator('option[value=wand]') }).selectOption('pen')
    const box = (await canvas.boundingBox())!
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2 + dy]
    await page.mouse.move(x - 40, y)
    await page.mouse.down()
    await page.mouse.move(x + 40, y, { steps: 8 })
    await page.mouse.up()
  }
  const leaveIsBlocked = () =>
    page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))

  await expect(canvas).toHaveCount(1)
  await page.getByRole('radio', { name: 'Axial' }).click()
  await draw(0)
  await page.getByRole('button', { name: 'Save Drawing' }).click()
  await create.click()
  expect(await leaveIsBlocked()).toBe(true)

  await change(page, 'niivue')
  await page.evaluate(() => {
    const { nvArray, selection } = (window as any).appProps
    selection.value = [1]
    // As a scene file with a drawing does.
    ;(window as any).second = nvArray.value[1]
    ;(window as any).second.drawIsEnabled = true
  })
  await change(page, 'freebrowse')
  expect(await page.evaluate(() => (window as any).second.drawIsEnabled)).toBe(false)
  await expect(create).toBeEnabled()
  await draw(20)

  // Opening replaces the scene, and with it the mask.
  const file = await (await page.request.get(BASE_URL + 'lesion.nii.gz')).body()
  const open = () =>
    page
      .getByTestId('gui-host-files')
      .setInputFiles({ name: 'other.nii.gz', mimeType: '', buffer: file })
  page.once('dialog', (dialog) => dialog.dismiss())
  await open()
  await expect(page.getByRole('button', { name: 'Save Drawing' })).toBeVisible()
  page.once('dialog', (dialog) => dialog.accept())
  await open()
  await expect(page.getByRole('button', { name: 'Save mask to file' })).toHaveCount(0)
  await isIdle(page)

  // The overlay of the first scene is still not in a file.
  expect(await leaveIsBlocked()).toBe(true)
  await change(page, 'niivue')
  // The images load at the same time, so either can be the first scene.
  const first = await page.evaluate(() => {
    const { nvArray, selection } = (window as any).appProps
    selection.value = [0]
    return nvArray.value[0].volumes[0].name as string
  })
  expect(first).not.toContain('other')
  await change(page, 'freebrowse')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save mask to file' }).click()
  expect((await download).suggestedFilename()).toBe(
    first.split('/').pop()!.replace('.nii.gz', '_mask.nii.gz'),
  )
  await isIdle(page)
  expect(await leaveIsBlocked()).toBe(false)
})

for (const gui of ['niivue', 'freebrowse']) {
  test(`the host opens, saves and reopens a scene in ${gui}`, async ({ page }) => {
    await page.goto(`${BASE_URL}?gui=${gui}`)
    const host = page.getByTestId('gui-controls')
    const files = page.getByTestId('gui-host-files')
    await expect(page.getByTestId(`gui-${gui}`)).toBeVisible()
    await isIdle(page)

    const image = await (await page.request.get(BASE_URL + 'lesion.nii.gz')).body()
    await files.setInputFiles({ name: 'lesion.nii.gz', mimeType: '', buffer: image })
    await expect(page.getByTestId('gui-host-status')).toContainText('(modified)')
    await isIdle(page)
    // Not check(), as the box follows the scene, which answers a moment later.
    await host.getByRole('checkbox').click()
    await expect(host.getByRole('checkbox')).toBeChecked()

    const download = page.waitForEvent('download')
    await host.getByRole('button', { name: 'Save' }).click()
    const saved = await readFile(await (await download).path())
    expect(saved.length).toBeGreaterThan(1000)
    await expect(page.getByTestId('gui-host-status')).not.toContainText('(modified)')

    await files.setInputFiles({ name: 'scene.nvd', mimeType: '', buffer: saved })
    await expect(page.getByTestId('gui-host-status')).toContainText('(modified)')

    await isIdle(page)

    await files.setInputFiles({
      name: 'broken.nii.gz',
      mimeType: '',
      buffer: Buffer.from('no image'),
    })
    await expect(page.getByTestId('gui-host-status')).toContainText('NIFTI')
    await isIdle(page)
  })
}
