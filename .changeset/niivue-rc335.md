---
'@niivue/react': patch
'niivue': patch
'@niivue/pwa': patch
'@niivue/jupyter': patch
'@niivue/streamlit': patch
'@niivue/tauri': patch
---

Update NiiVue to 1.0.0-rc.335. An MGH/MGZ segmentation that carries its own color table (SynthSeg, samseg) shows the colors and names of that table. Segmentations with labels outside the FreeSurfer table no longer get FreeSurfer names. Large volumes appear and pan faster, and `.nrrd` files with Windows line endings load.
