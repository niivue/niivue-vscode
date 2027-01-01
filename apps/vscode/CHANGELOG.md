# Change Log

## 2.16.0

### New features

- Try FreeBrowse, another interface for viewing and drawing masks, on the images you have open: **Experimental > FreeBrowse** in the **...** menu. Masks are saved through the VS Code dialog. If you close a viewer or VS Code with an unsaved mask, a copy is kept and you are asked whether to save it. ([#413](https://github.com/niivue/niivue-vscode/pull/413))
- VS Code, experimental: let an AI agent such as Claude Code open images of the workspace, change the view, read voxel values and take screenshots. Off by default; turn on `niivue.mcp.enabled` and run "NiiVue: Copy MCP Connection Command". What the agent reads, including image data, goes to its AI provider. ([#409](https://github.com/niivue/niivue-vscode/pull/409))

## 2.14.3

### Fixes and improvements

- Opening a scene (`.nvd`) shows it as it was saved: with its view, interpolation, crosshair, radiological convention and colorbar. The menus follow, and other open images take these settings too. **Multiplanar + Render** brings back a 3D tile that the scene hides. The same holds for a view or setting that code sets on an open NiiVue instance. ([#400](https://github.com/niivue/niivue-vscode/pull/400))
- An image that goes blank because too many are open now says so, instead of staying black or asking to turn on graphics acceleration. Closing an image makes room for another one right away. ([#406](https://github.com/niivue/niivue-vscode/pull/406))

## 2.14.2

### Fixes and improvements

- With several images open, the Overlay menu acts on the image it shows the entries for, and Replace keeps the old overlay until the new one is loaded. ([#383](https://github.com/niivue/niivue-vscode/pull/383))
- Set Header and Set Headers to 1 change the voxel size and origin of the shown images again. ([#382](https://github.com/niivue/niivue-vscode/pull/382))
- Show an error for a surface or tract file that cannot be read, instead of an empty view. ([#382](https://github.com/niivue/niivue-vscode/pull/382))
- Images whose name contains a % sign open again. The S key without an image, and closing an image while its color scale box is open, no longer break the viewer. ([#381](https://github.com/niivue/niivue-vscode/pull/381))
- JupyterLab: a file that cannot be read shows its error in its own tile or on the image it was added to, instead of replacing the whole viewer. ([#386](https://github.com/niivue/niivue-vscode/pull/386))

## 2.14.1

### Fixes and improvements

- Load the separate data file of an NRRD header (.nhdr), as for .mhd. ([#370](https://github.com/niivue/niivue-vscode/pull/370))
- Update NiiVue to 1.0.0-rc.335. An MGH/MGZ segmentation that carries its own color table (SynthSeg, samseg) shows the colors and names of that table. Segmentations with labels outside the FreeSurfer table no longer get FreeSurfer names. Large volumes appear and pan faster, and `.nrrd` files with Windows line endings load. ([#374](https://github.com/niivue/niivue-vscode/pull/374))
- Show the reason when an overlay cannot be added. The open image stays. ([#379](https://github.com/niivue/niivue-vscode/pull/379))
- Show the position of TIFF images in µm instead of labelling it mm, and add the unit to the voxel size. ([#379](https://github.com/niivue/niivue-vscode/pull/379))
- Open files reached through a symbolic link that leaves the workspace. VS Code 1.146 and later refuse to serve them to the viewer, which stayed empty. ([#375](https://github.com/niivue/niivue-vscode/pull/375))

## 2.14.0

### New features

- Add FreeSurfer `.label` files to an open surface, with Overlay > MeshOverlay or Shift+drop. Several files chosen together become one layer with a color and a legend entry per label. ([#364](https://github.com/niivue/niivue-vscode/pull/364))
- FreeSurfer segmentations (`aseg.mgz`, `aparc+aseg.mgz` and similar) show the FreeSurfer colors, also as an overlay. The value readout names the structure under the crosshair, and a legend lists the structures in the image. ([#364](https://github.com/niivue/niivue-vscode/pull/364))

### Fixes and improvements

- Update NiiVue to 1.0.0-rc.313: the spectrum of a NIfTI-MRS file shows right after loading, and a few extreme voxels no longer blow up the default display range. ([#364](https://github.com/niivue/niivue-vscode/pull/364))

## 2.12.0

### New features

- Open TIFF and Zeiss LSM image stacks (`.tif`, `.tiff`, `.lsm`) as volumes, one slice per page; multi-channel stacks show their first channel. JupyterLab offers TIFF files under **Open With**. ([#359](https://github.com/niivue/niivue-vscode/pull/359))
- Set the display range from the shown frame with **Auto** in **ColorScale**, choose how many percent of the voxels to leave out at each end, and let the range follow every frame change of a 4D image, so complex and spectroscopy images no longer open black on most frames. ([#360](https://github.com/niivue/niivue-vscode/pull/360))
- Show the spectrum of the crosshair voxel for NIfTI-MRS spectroscopy images in **Multiplanar + Timeseries**. ([#356](https://github.com/niivue/niivue-vscode/pull/356))

### Fixes and improvements

- Surface data such as FreeSurfer `.annot`, `.curv` and `.thickness` files added as an overlay (Shift+drop onto a surface, or the overlay dialog) is drawn on the shown surface instead of failing to load as a new mesh. ([#362](https://github.com/niivue/niivue-vscode/pull/362))
- Open FreeSurfer surfaces (`lh.pial`, `lh.white`, `lh.inflated`, `lh.sphere`, `lh.smoothwm`, `lh.qsphere`) directly: VS Code opens them in NiiVue on double-click, JupyterLab lists them and opens them, the desktop app's open dialog and the installed web app offer them. In JupyterLab, the overlay dialog also offers FreeSurfer surface data (`.annot`, `.curv`, `.thickness`, `.sulc`, `.area`) and `.smp`/`.stc` files. ([#363](https://github.com/niivue/niivue-vscode/pull/363))
- Open complex-valued NIfTI images again; they show their real part. ([#356](https://github.com/niivue/niivue-vscode/pull/356))
- Fix **Next Volume** and **Previous Volume** on a tile of overlaid images: they cycle through the images as the background. ([#356](https://github.com/niivue/niivue-vscode/pull/356))
- Clicking a menu in the menu bar (Add Image, NVDocument, Screenshot, View, ColorScale, Overlay, Header) now opens it instead of running a hidden default action such as resetting the view. That action is an entry in the menu, and its keyboard shortcut still works. **Select** still switches selection mode on and off with its label; its arrow is now a larger target of its own. The NiiVue logo menu drops its small arrow to save space. ([#358](https://github.com/niivue/niivue-vscode/pull/358))
- Fix MRtrix `.mif` images that failed to open. The installed PWA and the desktop app's open dialog now also list `.mif` and MINC `.mnc` files. ([#359](https://github.com/niivue/niivue-vscode/pull/359))
- **Multiplanar + Timeseries** shows the time-course graph in the fourth tile of the multiplanar view again, with the slices at full size. A spectrum or physiological trace, which shows as a column right of the slices, gets its own room instead of squeezing the slices. ([#354](https://github.com/niivue/niivue-vscode/pull/354))
- Open images whose file extension is written in capitals, such as `Stack.TIF` or `scan.NII.GZ`. ([#359](https://github.com/niivue/niivue-vscode/pull/359))

## 2.10.0

### New features

- Show how to cite the NiiVue wrapper ecosystem paper: the **About** dialog and a new **Cite NiiVue VS Code** entry in the NiiVue logo menu give the reference, with buttons to copy it as text or BibTeX. After a screenshot is saved, a short note names the file and the paper to cite. ([#305](https://github.com/niivue/niivue-vscode/pull/305))
- Open DICOM files that have no file extension. In VS Code, opening one DICOM file loads the whole series from its folder. ([#230](https://github.com/niivue/niivue-vscode/pull/230))
- Open GraphML files (`.graphml`), such as vessel skeletons and brain networks, as a network of nodes and edges. ([#257](https://github.com/niivue/niivue-vscode/pull/257))
- Update the NiiVue core to 1.0 (release candidate). It renders with WebGL2 and without antialiasing; in the web app, `?backend=webgpu` switches to WebGPU. ([#252](https://github.com/niivue/niivue-vscode/pull/252))
- Open NiiVue documents (`.nvd`, `.nvd.json`) like images: from the VS Code Explorer, the JupyterLab file browser, the desktop Open File dialog or the Streamlit component. **Save as JSON** writes the JSON document format that other NiiVue tools read. ([#304](https://github.com/niivue/niivue-vscode/pull/304))
- Add a **Screenshot** button that saves the visible tiles as a PNG figure at twice the screen resolution. With several tiles open, the dropdown can save only the selected tile. VS Code and JupyterLab ask where in the workspace to save it. ([#300](https://github.com/niivue/niivue-vscode/pull/300))
- Save the current scene as a NiiVue document (`.nvd`) from the new **NVDocument** menu, and open it again to restore its images and view settings. ([#235](https://github.com/niivue/niivue-vscode/pull/235))
- Reorder images by dragging the grab strip at the top of a tile onto another tile. ([#107](https://github.com/niivue/niivue-vscode/pull/107))
- Add **View > Tile Spacing** to set the gap between tiles, and fix the last tile spilling off screen when several images are open. ([#238](https://github.com/niivue/niivue-vscode/pull/238))

### Fixes and improvements

- Fix keyboard shortcuts acting twice on the focused tile. The crosshair keys (`H`, `J`, `K`, `L`, `Ctrl+U`, `Ctrl+D`) move the crosshair in every selected tile. In VS Code, viewer shortcuts only work while the viewer has focus, so they no longer take keys typed into Quick Open or the Command Palette. ([#242](https://github.com/niivue/niivue-vscode/pull/242))
- Make the menu bar more compact.
- Load files from every folder of a multi-root workspace. The viewer itself now only fetches files inside the workspace folders; other files are still opened through the extension. Opening a folder whose files add up to more than 2 GB shows an error in the viewer, and a DICOM file in such a folder loads on its own with a warning. A folder that fails to open shows the error instead of an empty viewer, and Siemens `.IMA` files inside the workspace now load. ([#323](https://github.com/niivue/niivue-vscode/pull/323))
- Open web links again with **NiiVue: Open Web Link** and the hover link on image URLs; a file that cannot be downloaded or read now shows its error in the viewer instead of an empty panel. ([#318](https://github.com/niivue/niivue-vscode/pull/318))
- Show the viewer in its own fonts; VS Code blocked them and fell back to system fonts. ([#317](https://github.com/niivue/niivue-vscode/pull/317))
- Fix images opened from the Explorer failing to load after a long wait with "fetchVolume failed to load ...: 408"; overlays and meshes opened from the workspace load again too. ([#327](https://github.com/niivue/niivue-vscode/pull/327))
- Fix "Failed to load image" appearing at random when several images are opened in a row. ([#267](https://github.com/niivue/niivue-vscode/pull/267))
- Center the About and Header dialogs in the window.
- Show the overlay's current colormap in the colormap list instead of an empty field. ([#335](https://github.com/niivue/niivue-vscode/pull/335))
- The menu bar uses a slightly smaller font and tighter spacing, so more menus fit before the "…" overflow, and the Header menu lists **Show Header**. ([#329](https://github.com/niivue/niivue-vscode/pull/329))
- Open DICOM files compressed with JPEG 2000 or JPEG-LS, which failed with "Failed to load image". ([#317](https://github.com/niivue/niivue-vscode/pull/317))
- Fix repeated work that built up with every redraw of the menu and image tiles and could slow the viewer down in long sessions. ([#317](https://github.com/niivue/niivue-vscode/pull/317))
- A tile says "Loading…" while its image loads, instead of "No image loaded". ([#327](https://github.com/niivue/niivue-vscode/pull/327))
- A tile that holds only meshes shows the 3D render for "Multiplanar + Render" (the default view) instead of 2D slices through the mesh, and the View menu and its shortcuts now change the view of such a tile. ([#328](https://github.com/niivue/niivue-vscode/pull/328))
- Warn right away when a NIfTI image is too large to display (more than 2 GB uncompressed), instead of failing after a long load. ([#256](https://github.com/niivue/niivue-vscode/pull/256))
- Open NiiVue documents (`.nvd`) more safely: a damaged or oversized document is refused instead of using up the memory. Documents are saved in the current format (version 11), which earlier beta builds cannot open; documents from earlier builds still open. Translucent overlays in the 3D render follow the opacity setting more evenly and look lighter than before. ([#332](https://github.com/niivue/niivue-vscode/pull/332))
- Fix NumPy `.npy` and `.npz` files with 64-bit integers, NumPy's default, showing as black or corrupt images. ([#259](https://github.com/niivue/niivue-vscode/pull/259))
- Show the NiiVue brain logo as the app icon, the file icon and in the menu bar. ([#169](https://github.com/niivue/niivue-vscode/pull/169))
- Fix opening headerless `.raw` files (the size and data type entered are applied and the image data is loaded), and `.mhd`/`.mha` images and overlays without a `TransformMatrix`, which showed NaN positions or did not draw. ([#327](https://github.com/niivue/niivue-vscode/pull/327))
- Move the position and value readout to the bottom left of the tile, clear of the 4D controls and the timeseries graph, and keep its width steady while the crosshair moves. ([#243](https://github.com/niivue/niivue-vscode/pull/243))
- Free a tile's graphics resources when it is closed, instead of keeping them until the viewer is reloaded. ([#317](https://github.com/niivue/niivue-vscode/pull/317))
- Show the file name on the tile label when only one image is open.
- Combine the image information and the crosshair position into one status bar at the bottom, and fix scrollbars that appeared after the menu bar changed size. ([#255](https://github.com/niivue/niivue-vscode/pull/255))
- Refresh the look of the menu bar and tiles. Menus that do not fit collapse into **More** instead of wrapping onto a second line. ([#151](https://github.com/niivue/niivue-vscode/pull/151))
- When WebGL2 is unavailable, the error on the tile explains that the graphics setup is the cause, not the file, and links to how to fix it. ([#251](https://github.com/niivue/niivue-vscode/pull/251))
- When the graphics backend fails to start, the error on the tile says which one failed. In the web app, `?backend=webgl2` or `?backend=webgpu` picks the backend. ([#272](https://github.com/niivue/niivue-vscode/pull/272))

## 2.9.0

### Minor Changes

- 62ecdef: Add keyboard shortcuts

### Patch Changes

- e98248f: Add monorepo-aware test coverage reporting with Vitest v8 coverage for all packages, Playwright V8 coverage via monocart-reporter for e2e tests, and a coverage aggregation script that produces a unified HTML report and per-package summary table.
- 23028fd: shift+drop adds files as overlays to the last canvas instead of creating new ones
  overlay handler resolves index -1 to last canvas with bounds check
  HeaderBox now uses signal effect instead of stale useEffect dependency
  added onVolumeUpdated callback to ExtendedNiivue, called after load
- a4517f2: Extend MHD detached-header support beyond the VS Code extension. The PWA, Jupyter and Streamlit apps now resolve a `.mhd` header's `ElementDataFile` reference and fetch (or forward) the paired `.raw` voxel data: PWA via drag/drop and `?images=` URL auto-fetch, Jupyter via the Contents API in the iframe, Streamlit via a new `paired_data` Python argument. When the paired raw file is missing or the reference is unsafe (path traversal, nested dirs), a clear "Missing paired data file…" warning is surfaced in the existing on-canvas error overlay instead of a silent black render. The VS Code path also rejects non-sibling references for consistency.
- 13147d5: Fix MHD files loading as a black image. MHD is a detached format where voxel data lives in a separate `.raw` file referenced by `ElementDataFile` in the header. NiiVue's URL-based loader does not auto-detect the paired `.raw` URL for MHD files, so the extension now parses the header, resolves the raw file URI, and passes it to the webview as `urlImgData` (URL path) or `pairedData` (binary-data path). The webview forwards `urlImgData` to NiiVue's `loadImages` call and uses a Blob URL to load `pairedData` when binary buffers are provided.
- 932d631: Fix **Add Image** / **Add Overlay** silently failing on VS Code Remote-SSH (and any session where the picked file sits outside `localResourceRoots`). Centralise the URL-vs-binary decision in a new `uriToImageBody` helper used by every load entry point, harden `isUriAccessible` to match on scheme + authority + path (so a `file://` workspace can't claim to host a `vscode-remote://` file in single-file mode), and fall back to `vscode.workspace.fs.readFile` whenever `webview.asWebviewUri` can't serve the file.
- 79610b8: Initial configuration for automated independent releases via Changesets.

## 2.7.0

### Added

- New 4D navigation panel.
- Improved error handling in canvas with descriptive error messages.
- Added support for `.mnc` files in JupyterLab extension.

### Fixed

- Fixed double loading issue for images where files would open twice.
