# NiiVue Tauri

A standalone desktop application for viewing medical images (NIfTI, DICOM, and more), built with [Tauri](https://tauri.app/) and the shared `@niivue/react` component library.

## Features

- **Native file access** - Load images directly from your filesystem without CORS restrictions
- **Scenes and figures** - Save NiiVue scene documents (`.nvd`) and screenshots through the native save dialog, and open `.nvd` files again
- **High-performance WebGL2** - Powered by the NiiVue rendering engine
- **Cross-platform** - Linux, macOS, and Windows
- **Updates** - Offers a new stable version at startup and installs it if you agree
- **Data privacy** - All processing happens locally; your images never leave your machine

### Drawing Masks with FreeBrowse (Experimental)

The **...** menu in the menu bar has **Experimental > FreeBrowse**, which opens the same images in [FreeBrowse](https://github.com/freesurfer/freebrowse), another interface for viewing and drawing masks. **Back to NiiVue** at the top returns to NiiVue with your images and masks. **Save mask to file** opens the save dialog and writes a NIfTI file on the grid of the image. NiiVue asks before it closes with an unsaved mask. FreeBrowse's own **Save Drawing** writes no file: it turns the drawing into an overlay, which **Save mask to file** saves as well.

## Prerequisites

- [Node.js](https://nodejs.org/) 18+
- [pnpm](https://pnpm.io/) 8+
- [Rust](https://rustup.rs/) (latest stable)
- Platform-specific:
  - **Linux**: `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`, `patchelf`
  - **macOS**: Xcode Command Line Tools
  - **Windows**: Microsoft Edge WebView2 (preinstalled on Windows 10/11)

## Development

```bash
# From the monorepo root
pnpm install

# Run in development mode (Vite dev server + Tauri window)
pnpm --filter @niivue/tauri dev
```

## Building

```bash
pnpm --filter @niivue/tauri build:bundle
# Output: apps/desktop-tauri/src-tauri/target/release/bundle/
```

## Testing

```bash
# TypeScript unit tests
pnpm --filter @niivue/tauri test

# Rust unit tests
cd apps/desktop-tauri/src-tauri && cargo test
```

## Security model

The renderer cannot read arbitrary files from the host. Every path that crosses the IPC boundary must be authorised first:

1. The user picks a file via the native dialog plugin (or drag-drops it into the window).
2. The frontend calls `registerOpenedPath` to authorise that path on the Rust side.
3. Subsequent `readFileBytes` / `getFileInfo` calls accept only authorised paths.
4. `listDirectory` is the only command that grows the allowlist server-side, for paths it has just surfaced.

Writing is limited the same way: `save_file` receives only the bytes and a suggested name, and writes where the user picks in the native save dialog it opens itself.

The CSP is tight (no `unsafe-eval`); the only IPC-callable Rust commands are `register_opened_path`, `read_file_bytes`, `get_file_info`, `list_directory`, and `save_file`, plus the Tauri-provided `dialog` and `store` plugins.

## Updates

At startup an installed app reads `latest.json` from the latest stable GitHub release (`src-tauri/src/updates.rs`). If it names a newer stable version, the app asks before it downloads it, and again before it installs it and restarts. On Windows the installer closes every open window of the app, which the second question says. Betas are never offered; an installed beta is offered its stable. Without a connection nothing happens.

The app accepts only updates signed with the key whose public half is `plugins.updater.pubkey` in `tauri.conf.json`. The private half and its password are the repository secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. **Do not lose or replace that key**: installed apps refuse updates signed with another one, and their users would have to install by hand.

`release_desktop.yml` builds with `tauri.release.conf.json`, which turns signing on, so a local build needs no key. Before publishing, `scripts/release-files.mjs` checks that every file is there and that every signature fits the public key, and writes `latest.json` for a stable release. A run for a stable release stops if it was not started on the tag of that version, or if the release is already published.

## Architecture

```
apps/desktop-tauri/
|-- src/                    # TypeScript frontend
|   |-- main.tsx           # Entry point
|   |-- tauri-bridge.ts    # Tauri IPC bridge for file I/O
|   |-- recent-files.ts    # Recent files persistence
|   `-- components/
|       |-- DesktopApp.tsx       # Main app wrapper
|       `-- DesktopHomeScreen.tsx # Home screen with file picker
|-- src-tauri/              # Rust backend
|   |-- src/
|   |   |-- main.rs        # Entry point
|   |   |-- lib.rs         # Commands & business logic
|   |   `-- updates.rs     # Update check at startup
|   |-- Cargo.toml         # Rust dependencies
|   |-- tauri.conf.json    # Tauri configuration
|   |-- tauri.release.conf.json # Signed update files, for release builds
|   `-- capabilities/      # Permission capabilities
|-- scripts/                # Release checks
|-- test/                   # Vitest unit tests
|-- index.html             # HTML entry point
|-- vite.config.ts         # Vite configuration
`-- package.json           # Node.js package config
```

## Known limitations / planned work

- **OS file association / CLI args** are not yet wired. Double-clicking a `.nii` file in Finder/Explorer or running `niivue-tauri /path/to/scan.nii` does not currently open the file in this app. Needs `tauri-plugin-single-instance` + `tauri-plugin-cli` integration.
- **Recent files** are persisted to disk but there is no UI surface to re-open them yet. The plumbing is in place; the home-screen list is a follow-up.

Both items are tracked as follow-up issues.
