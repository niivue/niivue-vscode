# Development Guide - NiiVue Monorepo

This guide covers development setup and workflows for the NiiVue monorepo containing VS Code, JupyterLab, PWA, Streamlit, and desktop projects.

## Prerequisites

- Node.js 22
- pnpm 10
- Python 3.8+ (for JupyterLab and Streamlit projects)
- VS Code (recommended)

## Dev Container Setup (Recommended)

The easiest way to get started is using the dev container:

1. **Install Prerequisites**:
   - [Docker](https://www.docker.com/products/docker-desktop)
   - [VS Code](https://code.visualstudio.com/)
   - [Dev Containers extension](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-containers)

2. **Open in Container**:
   - Clone the repository
   - Open in VS Code
   - Click "Reopen in Container" when prompted
   - The dev container will automatically install all dependencies

## Manual Setup

### 1. Clone and Install

```bash
git clone https://github.com/niivue/niivue-vscode.git
cd niivue-vscode
pnpm install
```

### 2. Build All Projects

```bash
pnpm build
```

## Project Structure

```
niivue-vscode/
├── apps/
│   ├── vscode/          # VS Code extension
│   ├── jupyter/         # JupyterLab extension
│   ├── pwa/             # Progressive Web App
│   ├── streamlit/       # Streamlit component
│   └── desktop-tauri/   # Desktop app (Tauri)
├── packages/
│   ├── niivue-react/    # Shared React components
│   ├── viewer-gui/      # Types for exchangeable viewer GUIs
│   ├── niivue-matlab/   # MATLAB package
│   └── viewer-protocol/ # Viewer-host protocol types
└── turbo.json           # Turborepo configuration
```

## Development Workflows

### Hot Reload Development (PWA)

For live development with React package changes automatically reflected:

```bash
pnpm dev:source
```

This runs:

- TypeScript type generation in watch mode for `@niivue/react`
- PWA dev server with Vite configured to use React source directly

Changes in `packages/niivue-react/src/` trigger hot reload in the PWA.

### Project-Specific Development

Each project has its own development workflow. See individual guides:

- **VS Code**: [apps/vscode/DEVELOPMENT.md](apps/vscode/DEVELOPMENT.md)
- **JupyterLab**: [apps/jupyter/DEVELOPMENT.md](apps/jupyter/DEVELOPMENT.md)
- **PWA**: [apps/pwa/DEVELOPMENT.md](apps/pwa/DEVELOPMENT.md)
- **Streamlit**: [apps/streamlit/README.md](apps/streamlit/README.md)
- **Desktop**: [apps/desktop-tauri/README.md](apps/desktop-tauri/README.md)

## Turborepo

The monorepo uses Turborepo for task orchestration and caching:

```bash
# Build with caching
turbo build
```

## pnpm Workspaces

```bash
# Install dependencies for all workspaces
pnpm install

# Run command in specific workspace
pnpm --filter niivue build
```

## @niivue/react Package

The core React components are shared across all applications.

## Testing

```bash
# Run all tests
pnpm test
```

## Linting and Formatting

```bash
# Lint all projects
pnpm lint

# Format code
pnpm format

# Check formatting
pnpm format:check

# Type check
pnpm type-check

# Check dependency versions
pnpm versions:check

# Fix dependency version mismatches
pnpm versions:fix
```

## Contributing

Issues and pull-requests are welcome.

### PR Preview Deployments

When you open a pull request that modifies the PWA (`apps/pwa/` or `packages/`), an automatic preview deployment is created:

- **Automatic Deployment**: Preview is built and deployed to GitHub Pages
- **Preview URL**: `https://niivue.github.io/niivue-vscode/pr-{NUMBER}/`
- **Auto-Updated**: Rebuilds when you push new commits
- **Auto-Cleaned**: Removed when the PR is closed

A bot will comment on your PR with the preview URL once deployment completes. This allows reviewers to test your changes in a production-like environment without manually building locally.

## Resources

- [Release Process](Release.md)
- [Turborepo Documentation](https://turbo.build/repo/docs)
- [pnpm Workspaces](https://pnpm.io/workspaces)
- [NiiVue Core Library](https://github.com/niivue/niivue)
- [VS Code Extension API](https://code.visualstudio.com/api)
- [JupyterLab Extension Guide](https://jupyterlab.readthedocs.io/en/stable/extension/extension_dev.html)
