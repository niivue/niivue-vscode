import { signal } from '@preact/signals'
import { expect, it, vi } from 'vitest'
import type { AppProps } from '../components/AppProps'
import type { ExtendedNiivue } from '../events'
import { createOwnGui } from '../gui/ownGui'

type Saver = (bytes: Uint8Array, name: string, mimeType: string) => Promise<string | null>
const app = vi.hoisted(() => ({ saver: null as Saver | null }))
vi.mock('../document', () => ({
  setFileSaver: (saver: Saver | null) => (app.saver = saver),
}))
vi.mock('../sceneSettings', () => ({ adoptSceneSettings: vi.fn() }))
vi.mock('@niivue/niivue', () => ({ SHOW_RENDER: {} }))

it('saves through the host that shows it, and only while it is shown', async () => {
  const appProps = { nvArray: signal([]), selection: signal([]) } as unknown as AppProps
  const gui = createOwnGui(appProps, () => <p>viewer</p>)
  const container = document.createElement('div')
  const mount = (saveFile: Saver) =>
    gui.mount(container, { scenes: { viewers: [] as ExtendedNiivue[], active: 0 }, saveFile })

  const first = vi.fn(async () => 'first')
  const second = vi.fn(async () => 'second')
  const handle = await mount(first)
  expect(container.textContent).toBe('viewer')
  expect(await app.saver?.(Uint8Array.of(1), 'scene.nvd', '')).toBe('first')
  await handle.unmount()
  expect(container.textContent).toBe('')
  expect(app.saver).toBeNull()

  await mount(second)
  expect(await app.saver?.(Uint8Array.of(1), 'scene.nvd', '')).toBe('second')
  expect(first).toHaveBeenCalledTimes(1)
})
