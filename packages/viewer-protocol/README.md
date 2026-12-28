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
| `client.ts`      | `ViewerCommands`, `SceneFile`, `ViewerEventMap`, `Disposable`  |
| `scene.ts`       | `SceneCommands` (part of `ViewerCommands`) and their values    |
| `gui.ts`         | `ViewerGui`, `GuiHandle`, `GuiContext`, `Scenes`               |

A host drives the viewer by the `ViewerCommands`: open files, describe the
scenes, get and set the view, read a voxel, take a screenshot, save. They use
plain data only, so they can cross a process boundary. `test/contract.ts` checks
any implementation of the commands.

`ViewerGui` mounts an exchangeable GUI on live viewer instances and works only
inside one page. A GUI supports three things: it starts on the instances, hands
them back, and saves through its host. The commands are not its concern: the
host adds them, as they act on the instances.

`@niivue/react` implements the commands for the viewer's own GUI
(`createViewerCommands`). Only the developer switch of the PWA (`?gui=`) mounts
GUIs through `ViewerGui`.

## Scope (v1, facade-first)

The envelope and capability handshake are **declared** for the upcoming VS Code
and Jupyter transports (Phase 1b+). v1 ships only the direct commands in the
same-window PWA host. The envelope is modeled on niivue/mono's unpublished
`@niivue/web-bridge`, but it is not wire-compatible with it.
