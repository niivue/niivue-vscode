# @niivue/matlab

## 0.2.1

### New features

- VS Code, experimental: let an AI agent such as Claude Code open images of the workspace, change the view, read voxel values and take screenshots. Off by default; turn on `niivue.mcp.enabled` and run "NiiVue: Copy MCP Connection Command". What the agent reads, including image data, goes to its AI provider. ([#409](https://github.com/niivue/niivue-vscode/pull/409))

## 0.2.0

### New features

- Show NIfTI, DICOM and surface files or workspace arrays inside a MATLAB figure with `niivue.show`, `niivue.compare` and `niivue.Viewer`, and read the crosshair, intensities and a rendered image back into MATLAB. Needs MATLAB R2023b or newer and no toolboxes. ([#408](https://github.com/niivue/niivue-vscode/pull/408))
