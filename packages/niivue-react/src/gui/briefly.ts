import type { Signal } from '@preact/signals'

const MESSAGE_MS = 8_000

/** A message over the images, which goes away by itself. */
export function showBriefly(message: Signal<string>, text: string): void {
  message.value = text
  setTimeout(() => {
    if (message.value === text) {
      message.value = ''
    }
  }, MESSAGE_MS)
}
