---
'niivue': patch
'@niivue/pwa': patch
'@niivue/jupyter': patch
'@niivue/tauri': patch
---

Open FreeSurfer surfaces (`lh.pial`, `lh.white`, `lh.inflated`, `lh.sphere`, `lh.smoothwm`, `lh.qsphere`) directly: VS Code opens them in NiiVue on double-click, JupyterLab lists them and opens them, the desktop app's open dialog and the installed web app offer them. In JupyterLab, the overlay dialog also offers FreeSurfer surface data (`.annot`, `.curv`, `.thickness`, `.sulc`, `.area`) and `.smp`/`.stc` files.
