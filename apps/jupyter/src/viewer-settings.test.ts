import type { ISettingRegistry } from '@jupyterlab/settingregistry'
import { afterEach, expect, it, vi } from 'vitest'
import { followSettings, hasFreeBrowse } from './viewer-settings'

function registry(value: unknown) {
  let changed = () => {}
  const settings = {
    get: () => ({ composite: value }),
    changed: { connect: (cb: () => void) => (changed = cb) },
  }
  return {
    load: async () => settings,
    set: (next: unknown) => {
      value = next
      changed()
    },
  }
}

afterEach(() => vi.restoreAllMocks())

it('shows the FreeBrowse button only while the setting is on', async () => {
  expect(await hasFreeBrowse()).toBe(false)
  const user = registry(undefined)
  followSettings(user as unknown as ISettingRegistry, 'id')
  expect(await hasFreeBrowse()).toBe(false)
  user.set(true)
  expect(await hasFreeBrowse()).toBe(true)
  user.set(false)
  expect(await hasFreeBrowse()).toBe(false)
})

it('leaves the button out when the settings cannot be read', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const broken = { load: () => Promise.reject(new Error('no schema')) }
  followSettings(broken as unknown as ISettingRegistry, 'id')
  expect(await hasFreeBrowse()).toBe(false)
})
