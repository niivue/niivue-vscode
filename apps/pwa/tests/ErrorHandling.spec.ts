import { expect, test } from './fixtures'
import { BASE_URL } from './utils'

test.describe('Error Handling', () => {
  test('shows error inside canvas when loading invalid file', async ({ page }) => {
    await page.goto(BASE_URL)

    // Attempt to load an invalid image
    const message = {
      type: 'addImage',
      body: {
        data: '',
        uri: 'https://invalid.example.com/nonexistent.nii.gz',
      },
    }
    await page.evaluate((m) => window.postMessage(m, '*'), message)

    // Verify error message appears
    await expect(page.locator('text=Failed to load image')).toBeVisible({ timeout: 15000 })
    // The detail line auto-retries via toBeVisible; no fixed settle needed.
    await expect(page.locator('div').filter({ hasText: /nonexistent|fetch/i }).first()).toBeVisible()

    // Close with the close button
    await page.getByRole('button', { name: 'Close' }).click()
    await expect(page.locator('text=Failed to load image')).not.toBeVisible()
  })

  test('warns that an oversized NIfTI is too large instead of trying to load it', async ({
    page,
  }) => {
    await page.goto(BASE_URL)

    // A minimal NIfTI-1 header declaring a 1400 x 1400 x 1000 int16 volume
    // (~3.65 GB of voxels) with no body. The size guard reads only the header
    // and refuses it before any allocation - see niivue/niivue-vscode#228.
    await page.evaluate(() => {
      const header = new Uint8Array(352)
      const dv = new DataView(header.buffer)
      dv.setInt32(0, 348, true) // sizeof_hdr -> NIfTI-1
      dv.setInt16(40, 3, true) // dim[0] = 3 dimensions
      dv.setInt16(42, 1400, true) // dim[1]
      dv.setInt16(44, 1400, true) // dim[2]
      dv.setInt16(46, 1000, true) // dim[3]
      dv.setInt16(72, 16, true) // bitpix = 16
      window.postMessage({ type: 'addImage', body: { data: header.buffer, uri: 'huge.nii' } }, '*')
    })

    await expect(page.locator('text=Image too large to display')).toBeVisible({ timeout: 15000 })
    await expect(page.getByText(/too large to display/i).first()).toBeVisible()

    await page.getByRole('button', { name: 'Close' }).click()
    await expect(page.locator('text=Image too large to display')).not.toBeVisible()
  })

  test('says when the browser dropped an image because too many are open', async ({ page }) => {
    await page.goto(BASE_URL)

    const open = (n: number) =>
      page.evaluate((n) => {
        const size = 8
        const data = new ArrayBuffer(352 + size ** 3)
        const dv = new DataView(data)
        dv.setInt32(0, 348, true) // sizeof_hdr -> NIfTI-1
        ;[3, size, size, size, 1, 1, 1, 1].forEach((v, i) => dv.setInt16(40 + 2 * i, v, true))
        dv.setInt16(70, 2, true) // datatype = uint8
        dv.setInt16(72, 8, true) // bitpix
        for (let i = 0; i < 4; i++) dv.setFloat32(76 + 4 * i, 1, true) // pixdim
        dv.setFloat32(108, 352, true) // vox_offset
        dv.setUint32(344, 0x6e2b3100, false) // magic "n+1"
        new Uint8Array(data, 352).forEach((_, i, voxels) => (voxels[i] = i % 200))
        window.postMessage({ type: 'initCanvas', body: { n } }, '*')
        for (let i = 0; i < n; i++) {
          window.postMessage({ type: 'addImage', body: { data, uri: `image${i}.nii` } }, '*')
        }
      }, n)
    const dropped = page.getByText('Too many images open')
    const close = page.getByRole('button', { name: 'Close' })

    // Chromium keeps 16 contexts and drops the oldest.
    await open(17)
    await expect(dropped).toHaveCount(1, { timeout: 30000 })
    await expect(page.getByText('Graphics initialization failed')).toBeHidden()

    // Closing frees the context once the image is attached, which its load waits for.
    await page.waitForFunction(() => (window as any).__niivue?.loadedCount >= 17)

    // What the message advises: close an image that shows, then open the dropped one again.
    await close.nth(10).click()
    await close.nth(0).click()
    await expect(dropped).toHaveCount(0)
    await open(1)
    await expect(page.locator('canvas')).toHaveCount(16)
    // A dropped image would show within this time; nothing signals that none was.
    await page.waitForTimeout(2000)
    await expect(dropped).toHaveCount(0)
  })
})
