import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { BASE_URL, waitForImageLoad } from './utils'

/**
 * The developer switch between the app's GUI and FreeBrowse. Normal builds do
 * not contain it: build and run with VITE_GUI_SWITCH=true.
 */
test.skip(process.env.VITE_GUI_SWITCH !== 'true', 'needs a build with VITE_GUI_SWITCH=true')

function scene(page: Page) {
  return page.evaluate(() =>
    (window as any).appProps.nvArray.value.map((nv: any) => ({
      isOnPage: !!nv.canvas?.isConnected && !!nv.view,
      colormap: nv.volumes[0]?.colormap,
      calMax: nv.volumes[0]?.calMax,
      sliceType: nv.sliceType,
    })),
  )
}

test('the scene survives the change to FreeBrowse and back', async ({ page }) => {
  await page.goto(`${BASE_URL}?gui=niivue`)
  await expect(page.getByTestId('gui-switch')).toBeVisible()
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

  await page.getByTestId('gui-switch').click()
  await expect(page.getByTestId('freebrowse-gui').locator('canvas')).toHaveCount(1)
  await expect.poll(async () => (await scene(page))[0].isOnPage).toBe(true)
  expect((await scene(page))[1].isOnPage).toBe(false)
  await page.getByRole('radio', { name: 'Coronal' }).click()

  await page.getByTestId('gui-switch').click()
  await expect(page.getByTestId('image-drop').locator('canvas')).toHaveCount(2)
  await expect.poll(async () => (await scene(page)).every((nv: any) => nv.isOnPage)).toBe(true)
  const [first, second] = await scene(page)
  expect(first).toMatchObject({ colormap: 'Hot', calMax: 2, sliceType: 1 })
  expect(second).toMatchObject({ ...before[1], sliceType: 1 })
})
