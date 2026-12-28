import { afterEach, expect, it, vi } from 'vitest'
import { saveInHost } from '../document'

afterEach(() => vi.unstubAllGlobals())

it('resolves in a webview to what the host answers to this file', async () => {
  const postMessage = vi.fn()
  vi.stubGlobal('vscode', { postMessage })
  const bytes = new Uint8Array([1, 2])
  const first = saveInHost(bytes, 'a_mask.nii.gz', 'application/gzip')
  const second = saveInHost(bytes, 'b_mask.nii.gz', 'application/gzip')
  const [a, b] = postMessage.mock.calls.map(([message]) => message.body)
  expect(a).toMatchObject({ filename: 'a_mask.nii.gz', data: 'AQI=' })

  const answer = (body: unknown) =>
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'fileSaved', body } }))
  answer({ id: b.id, path: 'sub-01/b_mask.nii.gz' })
  answer({ id: a.id, path: null })
  expect(await first).toBeNull()
  expect(await second).toBe('sub-01/b_mask.nii.gz')
})
