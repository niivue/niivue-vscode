# Improvement backlog

Findings from a repository review in September 2026 that are not fixed yet.
Each item names the files involved; line numbers are approximate and drift as
the code changes. Items marked _(not re-checked)_ come from a code review and
were not reproduced; confirm them before starting. An item that names a pull
request has a fix under review there.

## Bugs users can hit

- [ ] **VS Code: DICOM files are read more than needed.** Checking an
      extension-less file for DICOM reads the whole file to look at 4 bytes,
      and a clicked `.dcm` is read twice.
- [ ] **VS Code: command palette entries that fail.** `niiVue.openFromExplorer`
      reads `items[0]` before checking `items` (`extension.ts`), so it throws
      when run from the palette. The 18 shortcut commands registered at the
      top of `extension.ts` do nothing when run from the palette. Fix: forward
      them to the active panel, or hide them with `menus.commandPalette`.
- [ ] **VS Code: errors are swallowed.** `createOrShow`,
      `createOrShowDcmFolder`, `createCompareView`, `resolveCustomEditor` and
      the `addOverlay` / `addImages` / `addDcmFolder` handlers have no
      `catch`, so failures leave an empty viewer. Compare calls `readFile` on
      a selected folder, and it skips `sendMhdMessage`, so a detached `.mhd`
      fails there.
- [ ] **Large saves fail.** Files the webview saves (NVDocument, screenshots)
      travel as base64 (`packages/niivue-react/src/document.ts` and `atob` in
      the extension), which needs about 4 times the file size in memory and
      throws above roughly 400 MB. Post the `Uint8Array` directly.
- [ ] **VS Code: every panel uses `retainContextWhenHidden: true`,** so each
      hidden tab keeps its WebGL context and volume data.
- [ ] **VS Code: activation and hover.** `activationEvents: ["*"]` activates
      the extension on every startup. The hover provider is registered for
      every language, rejects when there is no link instead of returning
      `undefined`, and its local path pattern drops directories
      (`data/sub-01/T1w.nii.gz` becomes `/T1w.nii.gz`).
- [ ] **Tile indices go stale after removing or reordering** _(not
      re-checked)_. `Volume.tsx` registers its location listener once with the
      first `volumeIndex`, and `remove` / `swap` / `insertAt` do not remap
      `selection` or `syncedIndices`.
- [ ] **Dropping files on a loaded tile skips MHD pairing and the NIfTI size
      guard** _(not re-checked)_. The drop handler in `Volume.tsx` duplicates
      `ImageDrop.tsx` without `buildImageMessageBodies`.
- [ ] **Message handling swallows errors** _(not re-checked)_. Rejections of
      `handleMessage` are not caught (`main.tsx`, `listenToMessages` in
      `events.ts`); fetches are not checked for `ok`; `replaceMeshOverlay`
      removes the old layer before fetching the new one; `?images=` fills
      tiles in completion order; `loadDicomSeries` renames `.ima` to `.dcm`
      before fetching the URL.
- [ ] **`postMessage` listeners accept messages from any window** _(not
      re-checked)_ (`listenToMessages` in `events.ts`, `main.tsx`). A page
      that opens or frames the PWA can make it load arbitrary URLs.
- [ ] **`viewer-protocol` adapter** _(not re-checked)_. `documentChanged` is
      emitted before the load finishes, `getDocument` returns the selected
      tile rather than the one `applyDocument` added, `ViewerClient` has no
      `dispose`, and several exports are unused.

## CI and process

- [ ] **Enforce formatting.** `pnpm format:check` fails on about 90 files.
      The root `package.json` configures lint-staged, but no git hook runs it.
      CI runs neither `format:check` nor `versions:check`. The Streamlit
      frontend's `lint` script only echoes "Lint passed". Format once in its
      own commit, then add the checks.
- [ ] **gh-pages preview cleanup loses runs** (#320). `cleanup_pwa_preview.yml`,
      `cleanup_coverage_preview.yml`, `coverage_report.yml` and
      `deploy_pwa_preview.yml` share the concurrency group
      `gh-pages-mutation`, and GitHub cancels older queued runs in a group
      (the cleanup for #310 was cancelled). gh-pages holds about 32 PWA
      previews and 22 coverage reports of closed PRs.
      `deploy_pwa_production.yml` pushes to the same branch under the group
      `pages`. Fix: a scheduled sweep that deletes `pr-N` folders of closed
      PRs, and one group for everything that pushes to gh-pages.
- [ ] **Enable `eslint-plugin-react-hooks`.** It is installed but not in
      `eslint.config.js`. Enabling it reports rules-of-hooks errors in
      `ScalingBox.tsx` (hooks after an early return) and exhaustive-deps
      warnings.
- [ ] **CI job setup.** Test jobs get build output through `actions/cache`
      without `fail-on-cache-miss`; seven jobs repeat the same setup steps (a
      composite action would do); `pull_request: branches: ['*']` does not
      match base branches containing `/`; most jobs have no
      `timeout-minutes`. The Streamlit job runs its tests twice, once plain
      and once for coverage with `continue-on-error`.

## Packaging and bundle size

- [ ] **Load the dcm2niix worker on demand.** Every host's main chunk carries
      the worker and its WASM as about 1.3 MB of base64; the PWA precache
      limit had to go up to 4,000,000 bytes for it. A dynamic import would
      keep it out of the initial load, but check it under the VS Code and
      Jupyter CSPs. The unused `worker.jpeg` asset that `@niivue/dcm2niix`
      references is still emitted too (1.4 MB with its map in the VS Code
      package).
- [ ] **`@niivue/react` package fields** _(not re-checked)_.
      `exports["./components"]` points to a file that is not built, the
      `types` condition comes after `import`, and `sideEffects` claims only
      CSS while some modules add window listeners at import. No app uses
      `dist/`, so `test` depending on a full library build costs time.
- [ ] **`computed()` in component bodies** (Menu, StatusBar, ScalingBox,
      Volume, MenuBar) creates new computeds on every render. Switch to
      `useComputed` only where the callback reads nothing but signals: Menu's
      computeds read `nv.volumes`, which changes without a signal update.

## Cleanup and docs

- [ ] Delete the unused root `.vscodeignore` (it describes an old `niivue/`
      layout) and `apps/vscode/enh.dcm` (a copy of the PWA test asset); add
      `coverage/` to `apps/vscode/.vscodeignore` and drop its stale entries.
- [ ] ESLint 10 ignores `.eslintignore` (its `**/public/**out` line is also
      two patterns joined), and the `ignores` in `eslint.config.js` are not
      global because that block also sets `files`.
- [ ] Replace `npm-run-all` (unmaintained, needs two overrides in the root
      `package.json`) with `concurrently` in `apps/jupyter`.
- [ ] The root `tsconfig.json` references leave out the desktop, Jupyter and
      Streamlit projects.
- [ ] Remove dead code: `WebviewCollection` and `NiiVueDocument.onDidDispose`
      in the VS Code extension, `noOp` in `Menu.tsx`, unused exports in
      `events.ts`.
- [ ] Declare `pnpm.onlyBuiltDependencies` so installs stop warning about
      ignored build scripts.
- [ ] VS Code CSP: try `'wasm-unsafe-eval'` instead of `'unsafe-eval'`, and
      generate the nonce with `crypto.getRandomValues`.
- [ ] Python metadata: `jupyterlab_niivue` allows Python 3.8 and lists
      classifiers up to 3.12; the Streamlit classifiers stop at 3.11 while CI
      tests 3.12.
- [ ] Vite configs use `__dirname` and an import without extension, which the
      planned native config loader will reject.
- [ ] Close or refresh the old Copilot drafts #113, #128, #134 and #135.

## Test gaps

- [ ] VS Code: `extension.ts` and `document.ts` have no tests;
      `resolveMhdPairedRawUri` (the path guard for `.mhd` data files),
      `openDcmFolder` and the compare view are untested.
- [ ] `@niivue/react`: `Volume.tsx`, `Nav4D.tsx`, `ImageDrop.tsx` and
      `hooks/index.ts` have no coverage; the file-type dispatch in
      `NiiVueCanvas.tsx` is barely tested.
