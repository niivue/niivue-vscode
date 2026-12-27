# @niivue/viewer-protocol

The transport-agnostic **Viewer-Host Protocol (VHP)** contract for niivue-based
viewers. This package is types-and-constants only - no runtime dependencies, no
NiiVue, no framework. It is the shared vocabulary; adapters (e.g.
`@niivue/react`) implement it.

## What's here

| Module           | Exports                                                        |
| ---------------- | ------------------------------------------------------------- |
| `envelope.ts`    | `CallEnvelope` / `ResultEnvelope` / `EventEnvelope` (+ guards) |
| `capabilities.ts`| `HostCapabilities`, `defaultBrowserCapabilities`              |
| `document.ts`    | `SceneDocument` (NiiVue `NVDocument` / `.nvd`, adopted as-is)  |
| `client.ts`      | `ViewerClient`, `JsonPatchOp`, `ViewerEventMap`, `Disposable`  |
| `gui.ts` (draft) | `ViewerGui`, `MountedGui`, `ViewerCommands`, `HostServices`    |
| `scene.ts` (draft) | `SceneCommands` and the types of their values               |

`gui.ts` is a draft for exchangeable GUIs. `ViewerGui` mounts a GUI on live
viewer instances and works only inside one page. `ViewerCommands` and
`HostServices` use plain data only, so they can also cross a process boundary.
Only the developer switch of the PWA (`?gui=`) uses it; nothing uses `pickFiles`
yet.

`scene.ts` drafts the commands on one open scene: describe, get and set the view,
read a voxel, screenshot. Nothing implements them yet.

## Scope (v1, facade-first)

The envelope and capability handshake are **declared** for the upcoming VS Code
and Jupyter transports (Phase 1b+). v1 ships only the `ViewerClient` facade over
the same-window PWA host, with `.nvd` import/export via `applyDocument` /
`getDocument`. The envelope is kept wire-compatible with niivue/mono's
unpublished `@niivue/web-bridge` so the local-first work converges with NiiVue
core later.
