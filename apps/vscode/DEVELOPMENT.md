# Development Guide - NiiVue VS Code Extension

This guide covers VS Code extension-specific development. For general monorepo setup and workflows, see the [root DEVELOPMENT.md](../../DEVELOPMENT.md).

## Quick Start

### Using Dev Container (Recommended)

The easiest way to get started:

1. Open this repository in VS Code
2. Click "Reopen in Container" when prompted
3. All dependencies are automatically installed

See [root DEVELOPMENT.md](../../DEVELOPMENT.md#dev-container-setup-recommended) for details.

### Manual Setup

```bash
# From repository root
pnpm install
pnpm build
```

## VS Code Extension Development

### Watch Mode

Start development with live reload:

```bash
# From repository root
pnpm dev:vscode
```

**What it does:**
- Watches extension code (`apps/vscode/src/`) and React components (`packages/niivue-react/src/`)
- Auto-rebuilds on file changes (2-5 seconds, optimized for dev)
- Auto-syncs built files to `apps/vscode/niivue/`
- Press `Ctrl+R` in Extension Development Host to reload changes

**Optimizations:**
- Skips `.d.ts` generation and minification in dev mode
- Uses polling for file watching (reliable in dev containers/remote filesystems)

### Debugging in VS Code

1. **Build once**: Run `pnpm build` (see above)
2. **Press `F5`** to start watch mode (the `watch:vscode` task) and launch the Extension Development Host
3. A new VS Code window opens with the extension loaded
4. Open a neuroimaging file (e.g., `.nii`, `.nii.gz`) to test
5. **See your changes:**
   - Make changes to `.ts` or `.tsx` files
   - Wait for the build to complete (watch console output)
   - Press `Ctrl+R` (or `Cmd+R`) in the Extension Development Host window
   - Your changes will be reflected!

### MCP Server (experimental)

With `niivue.mcp.enabled` on (user settings only, off by default), the extension host serves
`http://127.0.0.1:<port>/mcp`, so an AI agent can open workspace files, change the view, read voxels
and take screenshots. *NiiVue: Copy MCP Connection Command* gives the command that connects one.

- `src/mcp.ts` follows the setting and keeps each workspace's token and port. `src/mcpServer.ts`
  holds the server and tools; it is a bundle of its own, loaded only while the setting is on. `packages/niivue-react/src/agent.ts` answers in the webview.
- The bridge and most tools come from `@niivue/nv-mcp`, whose version must be the one that names the
  installed `@niivue/niivue` as its peer dependency. Its own server needs Bun and is not used.
- The webview opens no connection: requests travel as `agent` messages between it and the extension.
- `pnpm run build && pnpm run test:e2e` (in `apps/vscode`) drives it in a real VS Code with a temporary
  profile. It uses the clipboard and restores its text. Set `VSCODE_PATH` to use an installed VS Code.

## Debugging Tips

- **Web-based development**: New features implemented in `packages/niivue-react` can be debugged with hot reload from the `apps/pwa` project.
- **WebView debugging**: Run command (ctrl+shift+p): `Developer: Open Webview Developer Tools`
- **Faster iteration**: For UI-heavy work, develop in the PWA app (`apps/pwa`) with instant HMR, then test in VS Code

## Project Structure

```
apps/vscode/
├── src/
│   ├── extension.ts          # Extension entry point
│   ├── editorProvider.ts     # Custom editor provider
│   └── ...
├── niivue/                    # Built @niivue/react assets
├── package.json               # Extension manifest
└── tsconfig.json             # TypeScript configuration
```

## Dependencies

### @niivue/react Package

The extension depends on the shared React components package:

```bash
# Build React package (required before building extension)
pnpm --filter @niivue/react build

# Watch React package for changes
pnpm --filter @niivue/react dev
```

The built React assets are copied to `apps/vscode/niivue/` during the VS Code build process.

### Build Target

The React package is built specifically for VS Code:

```bash
BUILD_TARGET=vscode pnpm --filter @niivue/react build
```

This configures the React app for WebView embedding without PWA features. It writes
a standalone bundle to `packages/niivue-react/dist-vscode/`, leaving the library
build in `dist/` untouched.

## Testing

### Manual Testing

1. Start the extension in debug mode (`F5`)
2. Test various file formats:
   - `mni152.nii.gz` - NIfTI format
   - `BrainMesh_ICBM152.lh.mz3` - Mesh format  
   - `enh.dcm` - DICOM format
3. Test features:
   - Single file viewing
   - Compare mode (select multiple files → right-click → "NiiVue: Compare")
   - Overlay functionality
   - Keyboard shortcuts

### Automated Tests

```bash
# Run tests for VS Code extension (package is named `niivue` — not `@niivue/vscode`)
pnpm --filter niivue test
```

## Publishing

Releases and betas are published by CI, which keeps stable versions on even
minors and betas on odd minors; see the monorepo's [Release.md](../../Release.md).
Do not publish a version by hand. To build a package locally:

```bash
cd apps/vscode
pnpm build
pnpm exec vsce package --no-dependencies
```

`--no-dependencies` is required: the extension bundles `@niivue/react`, and
vsce's dependency scan fails on pnpm workspace links.

## Marketplace-Specific Requirements

### VS Code Marketplace

- Extension must be packaged with `vsce package`
- Must have valid publisher ID in `package.json`
- Requires Personal Access Token with Marketplace (publish) scope

### Open VSX Registry

- Alternative marketplace for VS Code extensions
- Required for VSCodium and other VS Code forks
- Compatible with same `.vsix` file format

## Resources

- [VS Code Extension API](https://code.visualstudio.com/api)
- [VS Code WebView API](https://code.visualstudio.com/api/extension-guides/webview)
- [Custom Editor Guide](https://code.visualstudio.com/api/extension-guides/custom-editors)
- [Publishing Extensions](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
- [Open VSX Registry](https://open-vsx.org/)
- [Root Development Guide](../../DEVELOPMENT.md)
