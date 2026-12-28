# Project tools

- **Turborepo**: Build orchestration and caching system
- **pnpm**: Package manager with workspace support
- **Vite**: Build tool for React components and PWA
- **TypeScript**: Type safety with project references across monorepo
- **ESLint**: Code quality and formatting
- **Preact**: Lightweight React alternative for components
- **Tailwind CSS**: Styling framework

# Project structure

Modern monorepo managed with Turborepo and pnpm workspaces:

## Applications (`apps/`)

- **`apps/vscode/`**: VS Code extension for NIfTI file viewing
- **`apps/pwa/`**: Progressive Web App (slim wrapper)
- **`apps/jupyter/`**: JupyterLab extension
- **`apps/streamlit/`**: Streamlit component
- **`apps/desktop-tauri/`**: Desktop app built with Tauri

## Packages (`packages/`)

- **`packages/niivue-react/`**: Core React components library
  - Reusable NiiVue viewer components
  - Used by all applications
- **`packages/viewer-gui/`**: Types for exchangeable viewer GUIs
- **`packages/niivue-matlab/`**: MATLAB package (viewer in a `uihtml` figure)
- **`packages/viewer-protocol/`**: Viewer-host protocol (types and constants only)

## Development

- Use `pnpm` for package management
- Use `pnpm build` for orchestrated builds
- TypeScript project references enable incremental compilation
- Workspace dependencies use `workspace:*` protocol

## Changesets

Add a changeset when a user of an app would notice the change. Follow
[`.changeset/README.md`](../.changeset/README.md) for when to add one, which
packages to name and how to write the summary. Create the file with
`pnpm changeset`, check it with `pnpm changeset status` and commit it with the PR.
