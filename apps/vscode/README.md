# NiiVue for VS Code

**WebGL 2.0 medical image viewer for Visual Studio Code**

A VS Code extension that uses [NiiVue](https://github.com/niivue/niivue) to display neuroimaging files directly in VS Code. View NIfTI files, meshes, tractography, and DICOM images with an interactive, hardware-accelerated viewer. Works seamlessly in remote sessions (SSH, WSL, containers) - especially useful for analyzing data on clusters and servers.

## Installation

Install from the VS Code Marketplace:

1. Open VS Code Extensions (`Ctrl+Shift+X`)
2. Search for "niivue" and install

Or install from the command line:

```bash
code --install-extension KorbinianEckstein.niivue
```

## Usage

### Opening Files

1. **Explorer**: Simply click any supported neuroimaging file in the VS Code Explorer
2. **Compare Multiple Files**: Select multiple files in Explorer, right-click → "NiiVue: Compare"
3. **Add Overlays**: Click the Overlay menu

### Saving Figures

Click **Screenshot** in the menu bar to save the visible tiles as a PNG at twice the on-screen resolution. The save dialog starts in the opened file's folder.

### Saving and Opening Scenes

**NVDocument** in the menu bar saves the selected tile as a NiiVue scene document: its images with their display settings and the view. **Save** writes a `.nvd` file, **Save as JSON** a readable `.nvd.json`. Click a `.nvd` file in the Explorer to open the scene again, or use **NVDocument > Load**; a `.nvd.json` opens with right-click → "NiiVue: Open". The scene brings its view, interpolation, crosshair, radiological convention and colorbar, which then apply to all open images; a setting that the file does not name is at NiiVue's default.

### Drawing Masks with FreeBrowse (Experimental)

The **...** menu in the menu bar has **Experimental > FreeBrowse**, which opens the same images in [FreeBrowse](https://github.com/freesurfer/freebrowse), another interface for viewing and drawing masks. **Back to NiiVue** at the top returns to NiiVue with your images and masks. **Save mask to file** writes a NIfTI file on the grid of the image. FreeBrowse's own **Save Drawing** writes no file: it turns the drawing into an overlay, which **Save mask to file** saves as well.

When you close a viewer or VS Code with a mask that is not saved, you are asked for it, after a crash or restart at the next start. For this the extension keeps a copy of the mask in its own storage until you save or discard it. Nothing is stored before you draw. The last one or two seconds of drawing can be missing in the copy of a large image.

### AI Agents (experimental)

An AI agent such as Claude Code can work with the viewers you have open: open images of the workspace, change the view, read voxel values and take screenshots.

1. Turn on **NiiVue > Mcp: Enabled** in the user settings. It is off by default.
2. Run **NiiVue: Copy MCP Connection Command** from the command palette and paste the command into a terminal in the workspace folder. Other agents take the address and the `Authorization` header from it.
3. Ask the agent, for example: "Open sub-01/anat/T1w.nii.gz and show it in axial slices."

> **Your data leaves the computer.** What the agent reads goes to its AI provider: voxel values, screenshots, file names. Do not connect one while images of patients or other people are in the workspace, unless your rules allow that provider to receive them.

- The agent opens only image files inside the workspace, but it can read every viewer you have open, also one with a file from elsewhere.
- The server accepts connections from this computer only, and only with the token in the copied command. Treat that command like a password.
- Each workspace has its own address and token, so connect the agent once per workspace. If NiiVue reports that the port moved, run `claude mcp remove niivue` and connect again.
- With SSH, WSL and containers the server runs on the remote side, so run the agent there too. In vscode.dev it is not available.

### Remote Development

NiiVue works with VS Code's remote development features:

- **SSH**: View images on remote servers without downloading
- **WSL**: Access Windows Subsystem for Linux files
- **Containers**: Work with images inside Docker containers
- **Codespaces**: Use in GitHub Codespaces environments
- **Web Version**: Works in [vscode.dev](https://vscode.dev) and [github.dev](https://github.dev)

## Screenshots

![Default view showing brain imaging in VS Code](https://raw.githubusercontent.com/niivue/niivue-vscode/main/apps/vscode/media/default_view.png)

![Comparing multiple images side-by-side](https://raw.githubusercontent.com/niivue/niivue-vscode/main/apps/vscode/media/compare_view.png)

![NiiVue in web-based VS Code](https://raw.githubusercontent.com/niivue/niivue-vscode/main/apps/vscode/media/web_based.png)

## Keyboard Shortcuts

All keyboard shortcuts are displayed in menus and button tooltips throughout the interface. Hover over any button or menu item to see its shortcut.

### Mouse Controls

- **Right Mouse**: Adjust contrast/brightness (windowing); with Zoom button pressed: drag to zoom
- **Middle Mouse**: Drag to pan
- **Mouse Scroll**: Change slice in currently hovered image
- **Shift + Mouse**: 2D dragging and 3D viewplane rotation

### Core NiiVue Shortcuts (Built-in)

These are NiiVue's default keys and cannot be customized:

**Navigation:**

- **← →**: Change volume in 4D images
- **V**: Cycle through view modes
- **C**: Cycle through clip plane orientations in 3D render

**Crosshair Movement:**

- **H**: Move crosshair to L (Left)
- **L**: Move crosshair to R (Right)
- **J**: Move crosshair to P (Posterior)
- **K**: Move crosshair to A (Anterior)
- **Ctrl+U**: Move crosshair to S (Superior)
- **Ctrl+D**: Move crosshair to I (Inferior)
- **Shift+U/Shift+D**: Superior/Inferior (browser-friendly; Ctrl+U/D is intercepted by browsers)

### UI Shortcuts (Customizable)

These shortcuts can be customized in VS Code's Keyboard Shortcuts editor (File → Preferences → Keyboard Shortcuts, search for "NiiVue"):

**View Modes:**

- **1**: Axial view
- **2**: Sagittal view
- **3**: Coronal view
- **4**: Render view
- **5**: Multiplanar + Render view
- **R**: Reset view/zoom

**Display Toggles:**

- **I**: Toggle interpolation
- **B**: Toggle colorbar
- **X**: Toggle radiological convention
- **M**: Toggle crosshair visibility
- **Z**: Toggle zoom drag mode
- **U**: Cycle UI visibility (Show All → Hide UI → Hide All)

**Actions:**

- **Ctrl+Shift+O** (Cmd+Shift+O on Mac): Add image
- **Ctrl+L** (Cmd+L on Mac): Add overlay
- **S**: Open colorscale menu
- **Ctrl+Shift+H** (Cmd+Shift+H on Mac): Show header information

> **Tip**: You can view all available shortcuts in the NiiVue menu bar at the top of the viewer, or by opening the VS Code Command Palette (Ctrl+Shift+P / Cmd+Shift+P) and typing "NiiVue".

## Supported Formats

- **Voxel-based**: [NIfTI](https://brainder.org/2012/09/23/the-nifti-file-format/) (.nii, .nii.gz), [NRRD](http://teem.sourceforge.net/nrrd/format.html) (.nrrd, .nhdr), [MRtrix MIF](https://mrtrix.readthedocs.io/en/latest/getting_started/image_data.html#mrtrix-image-formats) (.mif, .mih), [AFNI HEAD/BRIK](https://afni.nimh.nih.gov/pub/dist/doc/program_help/README.attributes.html), [MGH/MGZ](https://surfer.nmr.mgh.harvard.edu/fswiki/FsTutorial/MghFormat), [ITK MHD](https://itk.org/Wiki/ITK/MetaIO/Documentation) (.mhd, .mha), [ECAT7](https://github.com/openneuropet/PET2BIDS/tree/28aae3fab22309047d36d867c624cd629c921ca6/ecat_validation/ecat_info) (.v), [DICOM](https://dicom.nema.org/medical/dicom/current/output/chtml/part10/chapter_7.html) (.dcm), MINC (.mnc, .mnc.gz), BrainVoyager (.vmr, .v16), NumPy (.npy, .npz)
- **Mesh-based**: [GIfTI](https://www.nitrc.org/projects/gifti/) (.gii), [FreeSurfer](http://www.grahamwideman.com/gw/brain/fs/surfacefileformats.htm) (pial, white, inflated), [MZ3](https://github.com/neurolabusc/surf-ice/tree/master/mz3) (.mz3), [STL](https://medium.com/3d-printing-stories/why-stl-format-is-bad-fea9ecf5e45) (.stl), [Wavefront OBJ](https://brainder.org/tag/obj/) (.obj), [PLY](<https://en.wikipedia.org/wiki/PLY_(file_format)>) (.ply), [BrainSuite DFS](http://brainsuite.org/formats/dfs/) (.dfs), [Legacy VTK](https://vtk.org/wp-content/uploads/2015/04/file-formats.pdf) (.vtk), [X3D](https://3dprint.nih.gov/) (.x3d), and others (ASC, BYU, GEO, ICO, OFF, SRF, NV)
- **Mesh Overlays**: [GIfTI](https://www.nitrc.org/projects/gifti/) (.gii), [MZ3](https://github.com/neurolabusc/surf-ice/tree/master/mz3) (.mz3), FreeSurfer (CURV, ANNOT, LABEL), SMP, STC
- **Tractography**: [TCK](https://mrtrix.readthedocs.io/en/latest/getting_started/image_data.html#tracks-file-format-tck) (.tck), [TRK](http://trackvis.org/docs/?subsect=fileformat) (.trk), [TRX](https://github.com/frheault/tractography_file_format) (.trx), VTK (.vtk), AFNI (.niml.tract)
- **Graphs**: GraphML (.graphml) node/edge graphs, shown as a connectome

## Web Version

A standalone [web version](https://niivue.github.io/niivue-vscode) is also available that can be installed as a Progressive Web App with file associations (Chrome/Edge only).

## Troubleshooting

### "Failed to load image: unable to get WebGL context" (Linux)

This viewer needs a WebGL2 context. If the editor cannot create one you will see "unable to get WebGL context. Maybe the browser doesn't support WebGL2." This is an environment / GPU issue, not a problem with the file, and it is most common on Linux.

**Cause.** Recent Chromium versions (the engine inside VS Code; WebGL context creation starts failing from around Chromium 144) no longer fall back to software WebGL automatically. When the webview has no working hardware WebGL2 - common with the **snap** build of VS Code, missing or blocklisted GPU drivers, or some Wayland setups - WebGL2 becomes unavailable. The same extension version works on Windows because Windows has a separate software fallback (Direct3D WARP) that is not affected.

**Recommended fix (restore hardware acceleration).**

- If VS Code was installed as a snap, reinstall the official `.deb` / apt build; snap confinement often blocks GPU access.
- Make sure GPU drivers are installed; on Wayland, trying an X11 session can also help.

**Temporary workaround (software rendering).** Re-enable Chromium's software renderer. Open the Command Palette, run **Preferences: Configure Runtime Arguments**, add the following to `argv.json`, then fully restart VS Code:

```json
{
  "enable-unsafe-swiftshader": true
}
```

This renders in software: it works, but 3D is slower. Note that this Chromium flag is officially temporary and may be removed in a future release, so prefer the hardware-acceleration fix where possible.

For details and to report your environment, see [issue #236](https://github.com/niivue/niivue-vscode/issues/236).

## Development

This extension is part of the [niivue-vscode monorepo](https://github.com/niivue/niivue-vscode). Contributions are welcome!

For development instructions, see [DEVELOPMENT.md](DEVELOPMENT.md).

If you encounter issues or have feature requests, please [open an issue on GitHub](https://github.com/niivue/niivue-vscode/issues).

## Citation

If you use this extension in published work, please cite:

Eckstein K, Androulakis A, Dao TT, et al. Seamless neuroimaging visualization: The NiiVue wrapper ecosystem. _Aperture Neuro_. 2026;6. [doi:10.52294/001c.167815](https://doi.org/10.52294/001c.167815)

## Support This Project

If you find this extension useful, please consider supporting its development:

<a href="https://opencollective.com/niivue/projects/niivue-vscode/donate" target="_blank">
  <img src="https://opencollective.com/niivue/donate/button@2x.png?color=blue" width="250" />
</a>

## License

BSD-2-Clause

## Credits

- Built with [NiiVue](https://github.com/niivue/niivue)
- Initial development at the Neurodesk team. [Neurodesk](https://neurodesk.org/) is a flexible and scalable data analysis environment for reproducible neuroimaging

## Related Projects

- [NiiVue JupyterLab Extension](https://pypi.org/project/jupyterlab-niivue/) - NiiVue for JupyterLab
- [NiiVue](https://github.com/niivue/niivue) - The core NiiVue library
- [NiiVue Web App](https://niivue.github.io/niivue/) - Offline NiiVue viewer
