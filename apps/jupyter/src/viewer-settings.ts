import type { ISettingRegistry } from '@jupyterlab/settingregistry'

let freeBrowse: Promise<boolean> = Promise.resolve(false)

/** Follow the user's settings of the plugin `id`. */
export function followSettings(registry: ISettingRegistry, id: string): void {
  freeBrowse = registry.load(id).then(
    (settings) => {
      const read = () => settings.get('freeBrowse').composite === true
      settings.changed.connect(() => {
        freeBrowse = Promise.resolve(read())
      })
      return read()
    },
    (error) => {
      console.error('Could not load the NiiVue settings:', error)
      return false
    },
  )
}

/** Whether new viewers show the experimental FreeBrowse button. */
export function hasFreeBrowse(): Promise<boolean> {
  return freeBrowse
}
