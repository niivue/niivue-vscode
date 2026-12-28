# @niivue/viewer-gui

Types for viewer GUIs that can be exchanged while a scene is open. A host (a web
app, an extension, a notebook widget) owns live viewer instances and lends them
to a GUI. The package has no dependencies and no code; the viewer class is a type
parameter.

It is private and may still change.

## What a GUI supports

1. **Start:** `mount(container, { scenes, saveFile })` attaches the instances it
   shows to its own canvases inside `container`.
2. **End:** `unmount()` removes everything it added and hands all instances back
   without a canvas. Edits are in the scenes by then.
3. **Save:** files go to `saveFile` of the host, never to a download of its own.

```ts
import type { NiiVue } from '@niivue/niivue'
import type { ViewerGui } from '@niivue/viewer-gui'

export const plainGui: ViewerGui<NiiVue> = {
  async mount(container, { scenes, saveFile }) {
    const nv = scenes.viewers[scenes.active]!
    const canvas = document.createElement('canvas')
    const save = document.createElement('button')
    save.textContent = 'Save'
    save.onclick = () =>
      saveFile(new Uint8Array(nv.serializeDocument()), 'scene.nvd', 'application/octet-stream')
    container.append(canvas, save)
    await nv.attachToCanvas(canvas)
    return {
      async unmount() {
        await releaseCanvas(nv) // see below
        container.replaceChildren()
        return scenes
      },
    }
  },
}
```

NiiVue has no call to take an instance off its canvas yet, so `releaseCanvas`
stands for the GUI's own code. `apps/pwa/src/gui/handover.ts` has a version for
NiiVue 1.0.0-rc.335.

## What is optional

- **Several scenes.** A GUI may show the active scene only. It keeps the others
  and hands them back.
- **Everything else.** Members added later are optional: a GUI ignores those it
  does not know, and a host does not expect them.

A host can drive the scenes through the instances. Until `unmount` it does not
learn which scene the user selected in a GUI that shows several, and it cannot
add a scene.

## What a GUI must not assume

The size of its container, that it is alone on the page, a UI framework in the
host, or that saving asks for a place or reports one.
