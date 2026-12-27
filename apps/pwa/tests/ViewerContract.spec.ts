import type { Page } from '@playwright/test'
import { viewerContract } from '../../../packages/viewer-protocol/test/contract'
import type { ViewerCommands } from '../../../packages/viewer-protocol/src'
import { expect, test } from './fixtures'
import { BASE_URL } from './utils'

/**
 * The commands of the GUI on the page, called from the test. Bytes cross as
 * base64.
 */
async function commandsOf(page: Page): Promise<ViewerCommands> {
  const listeners = new Map<number, (payload: any) => void>()
  await page.exposeFunction('notifyContract', (id: number, payload: unknown) =>
    listeners.get(id)?.(payload),
  )
  const encode = (value: unknown) =>
    JSON.stringify(value, (_, part) =>
      part instanceof ArrayBuffer ? { base64: Buffer.from(part).toString('base64') } : part,
    )
  // A subscription is sent without waiting, so the calls after it wait.
  let subscribing: Promise<unknown> = Promise.resolve()
  const call = async (method: string, args: unknown[]) => {
    await subscribing
    const answer = await page.evaluate(
      async ([method, json]) => {
        const args = JSON.parse(json!, (_, part) =>
          typeof part?.base64 === 'string'
            ? Uint8Array.from(atob(part.base64), (c) => c.charCodeAt(0)).buffer
            : part,
        )
        const toBase64 = (bytes: Uint8Array) => {
          let text = ''
          bytes.forEach((byte) => (text += String.fromCharCode(byte)))
          return btoa(text)
        }
        const result = await (window as any).viewerClient[method!](...args)
        return JSON.stringify(result, (_, part) =>
          part instanceof Uint8Array ? { base64: toBase64(part) } : part,
        )
      },
      [method, encode(args)],
    )
    return JSON.parse(answer, (_, part) =>
      typeof part?.base64 === 'string' ? Uint8Array.from(Buffer.from(part.base64, 'base64')) : part,
    )
  }
  const methods = ['openFiles', 'getDocument', 'describeScenes', 'getView', 'setView'] as const
  const commands = Object.fromEntries(
    [...methods, 'readVoxel', 'screenshot'].map((method) => [
      method,
      (...args: unknown[]) => call(method, args),
    ]),
  )
  let count = 0
  const on: ViewerCommands['on'] = (event, cb) => {
    const id = count++
    listeners.set(id, cb)
    const subscribe = page.evaluateHandle(
      ([event, id]) => {
        const w = window as any
        return w.viewerClient.on(event, (payload: unknown) => w.notifyContract(id, payload))
      },
      [event, id] as const,
    )
    subscribing = Promise.all([subscribing, subscribe])
    return {
      dispose() {
        const dispose = subscribe.then((handle) => handle.evaluate((it: any) => it.dispose()))
        subscribing = Promise.all([subscribing, dispose])
      },
    }
  }
  return { ...commands, on } as unknown as ViewerCommands
}

const hasGuiSwitch = process.env.VITE_GUI_SWITCH === 'true'

/** The own GUI in every build; both through the developer switch in builds that have it. */
for (const query of hasGuiSwitch ? ['', '?gui=niivue', '?gui=freebrowse'] : ['']) {
  test.describe(`viewer commands ${query || 'of the app'}`, () => {
    for (const { name, run } of viewerContract) {
      test(name, async ({ page }) => {
        await page.goto(BASE_URL + query)
        await page.waitForFunction(() => (window as any).viewerClient)
        if (query) {
          await expect(page.getByTestId(`gui-${query.slice(5)}`)).toBeVisible()
          await expect(page.getByTestId('gui-switch')).toBeEnabled()
        }
        await run(await commandsOf(page))
      })
    }
  })
}
