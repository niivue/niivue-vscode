import { NiiVueSettings, defaultSettings } from '@niivue/react'

export function getSettings(): NiiVueSettings {
  const savedSettings = localStorage.getItem('userSettings')
  const settings: NiiVueSettings = savedSettings ? JSON.parse(savedSettings) : defaultSettings
  return {
    ...settings,
    menuItems: { ...defaultSettings.menuItems!, ...settings.menuItems, freeBrowse: true },
  }
}
