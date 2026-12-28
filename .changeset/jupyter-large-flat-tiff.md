---
'@niivue/jupyter': patch
---

JupyterLab: TIFFs of 64 MiB or more without a usable pyramid, such as ImageJ and Fiji stacks, can be opened as a volume again. NiiVue shows the file size and loads the whole file only after a click, also for overlays. The message about failed tiles disappears once the tiles have loaded.
