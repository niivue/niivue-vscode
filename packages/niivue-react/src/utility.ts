import NiiVue from '@niivue/niivue'
import type { NVImage, NVConnectomeOptions } from '@niivue/niivue'
import { isNiftiName, NIFTI_PEEK_BYTES, niftiTooLargeWarning } from './nifti'

/** `name` percent-decoded, or as it is when it is not valid percent-encoding (`50%.nii`). */
export function decodeName(name: string): string {
  try {
    return decodeURIComponent(name)
  } catch {
    return String(name) // a DICOM folder has a list of names
  }
}

// This function computes the display names for each NiiVue instance in the array
// It handles duplicate names by using overlay or layer names of the last item
export function getNames(nvArray: NiiVue[]) {
  // Get base names (first volume or mesh)
  const baseNames = nvArray.map((item) => {
    if (item.volumes.length > 0) {
      return decodeName(item.volumes[0].name)
    }
    if (item.meshes.length > 0) {
      // v1: NVMesh.name is optional; fall back to '' for a freshly created mesh.
      return decodeName(item.meshes[0].name ?? '')
    }
    if ((item as any).uri) {
      return decodeName((item as any).uri)
    }
    return ''
  })

  // Check for duplicates
  const nameCount = new Map<string, number>()
  baseNames.forEach((name) => {
    nameCount.set(name, (nameCount.get(name) || 0) + 1)
  })

  // Use last overlay only for items with duplicate base names
  return nvArray.map((item, idx) => {
    const baseName = baseNames[idx]
    const hasDuplicate = nameCount.get(baseName)! > 1

    if (!hasDuplicate) {
      return baseName
    }

    // For volumes with duplicates: use last overlay if available
    if (item.volumes.length > 1) {
      return decodeName(item.volumes[item.volumes.length - 1].name)
    }
    if (item.volumes.length > 0) {
      return baseName
    }

    // For meshes with duplicates: use last layer if available
    if (item.meshes.length > 0) {
      const mesh = item.meshes[0]
      if (mesh.layers && mesh.layers.length > 0) {
        const lastLayer = mesh.layers[mesh.layers.length - 1]
        if (lastLayer.name) {
          return decodeName(lastLayer.name)
        }
      }
      return baseName
    }

    return ''
  })
}

// This function finds common patterns in the names and only returns the parts of the names that are different
export function differenceInNames(names: string[], rec = true) {
  if (names.length === 0) {
    return []
  }
  // A lone name has nothing to differ from; stripping the "common" part would
  // leave it empty, so show its file name instead.
  if (names.length === 1) {
    // The address of a folder ends with a slash.
    return [names[0].replace(/\/+$/, '').split('/').pop() ?? '']
  }
  const minLen = Math.min(...names.map((name) => name.length))
  let startCommon = minLen
  outer: while (startCommon > 0) {
    const chars = names[0].slice(0, startCommon)
    for (let i = 1; i < names.length; i++) {
      if (names[i].slice(0, startCommon) !== chars) {
        startCommon -= 1
        continue outer
      }
    }
    break
  }
  // if startCommon points to a number then include all preceding numbers including "." as well
  while (
    startCommon > 0 &&
    (names[0].slice(startCommon - 1, startCommon) === '.' ||
      (names[0].slice(startCommon - 1, startCommon) >= '0' &&
        names[0].slice(startCommon - 1, startCommon) <= '9'))
  ) {
    startCommon -= 1
  }
  // if startCommon points to a letter then include all preceding letters as well
  while (
    startCommon > 0 &&
    names[0].slice(startCommon - 1, startCommon).toLowerCase() >= 'a' &&
    names[0].slice(startCommon - 1, startCommon).toLowerCase() <= 'z'
  ) {
    startCommon -= 1
  }

  let endCommon = minLen
  outer: while (endCommon > 0) {
    const chars = names[0].slice(-endCommon)
    for (let i = 1; i < names.length; i++) {
      if (names[i].slice(-endCommon) !== chars) {
        endCommon -= 1
        continue outer
      }
    }
    break
  }
  // if endCommon points to a number then include all following numbers as well
  while (
    endCommon > 0 &&
    names[0].slice(-endCommon, names[0].length - endCommon + 1) >= '0' &&
    names[0].slice(-endCommon, names[0].length - endCommon + 1) <= '9'
  ) {
    endCommon -= 1
  }
  // if endCommon points to a letter then include all following letters as well
  while (
    endCommon > 0 &&
    names[0].slice(-endCommon, names[0].length - endCommon + 1) >= 'a' &&
    names[0].slice(-endCommon, names[0].length - endCommon + 1) <= 'z'
  ) {
    endCommon -= 1
  }

  const diffNames = names.map((name) => name.slice(startCommon, name.length - endCommon))

  // If length is greater than display length, then split by folder and diff again for first folder and filename and join
  if (rec) {
    const folders = diffNames.map((name) => name.split('/').slice(0, -1).join('/'))
    const diffFolders = differenceInNames(folders, false)
    const filenames = diffNames.map((name) => name.split('/').slice(-1)[0])
    const diffFilenames = differenceInNames(filenames, false)
    diffNames.forEach((_, i) => {
      let separator = ' - '
      if (!diffFolders[i] || !diffFilenames[i]) {
        separator = ''
      }
      diffNames[i] = diffFolders[i] + separator + diffFilenames[i]
    })
  }
  return diffNames
}

// DICOM Part 10 files start with a 128-byte preamble followed by the
// magic bytes "DICM". Scanner exports often have no file extension (or a
// bare UID as the name), so content sniffing is the only reliable check.
const DICM_OFFSET = 128

export function isDicomData(data: unknown): boolean {
  let bytes: Uint8Array | number[]
  if (data instanceof ArrayBuffer) {
    bytes = new Uint8Array(data)
  } else if (ArrayBuffer.isView(data)) {
    bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  } else if (Array.isArray(data) && typeof data[0] === 'number') {
    // postMessage across some bridges serializes buffers to number arrays
    bytes = data
  } else {
    return false
  }
  return (
    bytes.length >= DICM_OFFSET + 4 &&
    bytes[DICM_OFFSET] === 0x44 && // D
    bytes[DICM_OFFSET + 1] === 0x49 && // I
    bytes[DICM_OFFSET + 2] === 0x43 && // C
    bytes[DICM_OFFSET + 3] === 0x4d // M
  )
}

/**
 * An MHA header for a headerless .raw file, from its size and data type as
 * entered by the user ("64 64 39 float"; the type defaults to float), or null.
 */
export function rawHeaderMHA(info: string): ArrayBuffer | null {
  const tokens = info.trim().split(/\s+/)
  const type = /^\d+$/.test(tokens[tokens.length - 1] ?? '') ? 'FLOAT' : tokens.pop()?.toUpperCase()
  const dims = tokens.map(Number)
  const supported = ['FLOAT', 'DOUBLE', 'CHAR', 'UCHAR', 'SHORT', 'USHORT', 'INT', 'UINT']
  if (!type || !supported.includes(type) || dims.length === 0 || dims.some((d) => !Number.isInteger(d) || d < 1)) {
    return null
  }
  const header = [
    'ObjectType = Image',
    `NDims = ${dims.length}`,
    `DimSize = ${dims.join(' ')}`,
    `ElementType = MET_${type}`,
    'TransformMatrix = 1 0 0 0 1 0 0 0 1',
    'ElementDataFile = image.raw',
  ].join('\n')
  return new TextEncoder().encode(header).buffer as ArrayBuffer
}

export function isMhaName(name: string): boolean {
  return /\.(mhd|mha)$/i.test(name.split(/[?#]/)[0])
}

/**
 * NiiVue's MHD/MHA reader takes the orientation only from TransformMatrix and
 * leaves an axis NaN without it (WebGPU then refuses to draw). Adds the line when
 * missing, from the MetaIO synonyms Rotation or Orientation, else identity.
 */
export function ensureMhaTransform(bytes: ArrayBuffer): ArrayBuffer {
  // latin1 keeps one character per byte, so string offsets are byte offsets.
  const text = new TextDecoder('latin1').decode(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 65536)))
  const end = text.search(/^ElementDataFile\s*=/m)
  if (end < 0 || /^TransformMatrix\s*=/m.test(text.slice(0, end))) {
    return bytes
  }
  const synonym = text.slice(0, end).match(/^(?:Rotation|Orientation)\s*=\s*(.+?)\s*$/m)
  const line = new TextEncoder().encode(`TransformMatrix = ${synonym?.[1] ?? '1 0 0 0 1 0 0 0 1'}\n`)
  const out = new Uint8Array(bytes.byteLength + line.byteLength)
  out.set(new Uint8Array(bytes, 0, end))
  out.set(line, end)
  out.set(new Uint8Array(bytes, end), end + line.byteLength)
  return out.buffer
}

export function isImageType(item: string) {
  // Exports from microscopes and scanners often use upper-case extensions (.TIF).
  const name = item.toLowerCase()
  return [
    '.nii',
    '.nii.gz',
    '.dcm',
    '.mha',
    '.mhd',
    '.nhdr',
    '.nrrd',
    '.mgh',
    '.mgz',
    '.npy',
    '.npz',
    '.v',
    '.v16',
    '.vmr',
    '.mnc',
    '.mnc.gz',
    '.mif',
    '.mif.gz',
    '.mih',
    '.tif',
    '.tiff',
    '.lsm',
  ].find((fileType) => name.endsWith(fileType))
}

/** Per-vertex data drawn on a surface, e.g. lh.aparc.annot or lh.thickness. */
export function isMeshLayerType(item: string) {
  const name = item.split(/[?#]/)[0].toLowerCase()
  return [
    '.annot',
    '.label',
    '.curv',
    '.crv',
    '.thickness',
    '.area',
    '.sulc',
    '.smp',
    '.stc',
  ].some((ext) => name.endsWith(ext))
}

/** A FreeSurfer surface region, e.g. lh.BA1_exvivo.label. */
export function isLabelFileName(item: string) {
  return /\.label$/i.test(item.split(/[?#]/)[0])
}

/**
 * The name to load `uri` under. VS Code writes the "+" of names like
 * apas+head.mgz as %2B, which NiiVue does not recognize as a segmentation.
 */
export function volumeName(uri: string) {
  return uri.replace(/%2B/gi, '+')
}

const NIFTI_INTENT_LABEL = 1002

const pickedLabelColormaps = new WeakMap<NVImage, string>()

/**
 * The colormap NiiVue gives a label map loaded without one: FreeSurfer's named
 * table for its segmentations (aseg.mgz), else 'Random', which also stands for a
 * table the file carries. Undefined for any other volume.
 */
export function labelColormap(vol?: NVImage): string | undefined {
  if (vol?.hdr?.intent_code !== NIFTI_INTENT_LABEL) return undefined
  const picked = pickedLabelColormaps.get(vol) ?? (vol.colormapLabel && vol.colormap)
  if (!picked) return vol.hdr.intent_name === 'freesurfer' ? 'freesurfer' : 'Random'
  // Kept for when the volume is switched to a continuous colormap.
  pickedLabelColormaps.set(vol, picked)
  return picked
}

/** Undo a default colormap that hid the label colors of a volume. */
export async function showLabelColors(nv: NiiVue, index: number) {
  const vol = nv.volumes[index]
  if (!labelColormap(vol) || vol.colormapLabel) return
  // NiiVue picks by the voxels too: an ID that FreeSurfer's table lacks rules it out.
  const { colormap } = await nv.prepareVolume({ ...vol, colormap: undefined })
  const current = nv.volumes.indexOf(vol)
  if (!colormap || current < 0) return
  pickedLabelColormaps.set(vol, colormap)
  await nv.setVolume(current, { colormap })
}

const EXPORT_NAME_EXTENSION =
  /\.(nii\.gz|nii|mnc\.gz|mnc|mif\.gz|mif|mih|gz|mgz|mgh|mz3|gii|dcm|mhd|mha|nrrd|nhdr|npy|npz|v16|vmr|v|tiff|tif|lsm|graphml|nvd\.json|nvd)$/i

/**
 * Base name for files exported from a volume or mesh: the (URL-decoded) file
 * name without directories or image extension. '' when nothing is left.
 */
export function imageBaseName(name: unknown): string {
  const text = decodeName(String(name ?? ''))
  return (text.split(/[/\\]/).pop() ?? '').replace(EXPORT_NAME_EXTENSION, '')
}

// ---- GraphML (vessel graph / brain network) support ----
//
// Tools such as SkelHub export vessel skeletons and brain networks as GraphML
// (an XML graph format). Each <node> carries world-space coordinates and each
// <edge> joins two nodes. We convert this to NiiVue's connectome model (the
// sparse JCON shape: a node/edge list plus display options) so the graph
// renders as spheres (nodes) joined by cylinders (edges), matching how the
// source tools preview these graphs as points and lines.

interface ConnectomeNode {
  name: string
  x: number
  y: number
  z: number
  colorValue: number
  sizeValue: number
}

interface ConnectomeEdge {
  first: number
  second: number
  colorValue: number
}

// A NiiVue connectome in the sparse JCON representation: node/edge lists plus
// the display options the mesh loader reads from the same JSON.
export type GraphmlConnectome = NVConnectomeOptions & {
  nodes: ConnectomeNode[]
  edges: ConnectomeEdge[]
}

// Direct element children of `parent` with the given local name. Used instead
// of getElementsByTagName so a nested subgraph's nodes/edges/data are not
// hoisted into the parent graph or element.
function directChildren(parent: Element, localName: string): Element[] {
  const result: Element[] = []
  for (let i = 0; i < parent.childNodes.length; i++) {
    const child = parent.childNodes[i]
    if (child.nodeType === 1 && (child as Element).localName === localName) {
      result.push(child as Element)
    }
  }
  return result
}

// Read the GraphML <key> table so <data key="..."> references resolve to their
// declared attribute names (e.g. key id "v_X" -> attribute "X").
function readGraphmlKeyNames(doc: Document): Map<string, string> {
  const keyNames = new Map<string, string>()
  const keys = doc.getElementsByTagNameNS('*', 'key')
  for (let i = 0; i < keys.length; i++) {
    const id = keys[i].getAttribute('id')
    if (!id) continue
    keyNames.set(id, keys[i].getAttribute('attr.name') ?? id)
  }
  return keyNames
}

// Collect an element's direct <data> children, keyed by resolved attribute
// name. Only direct children are read so a nested subgraph cannot leak its
// values into the parent node/edge.
function readGraphmlData(element: Element, keyNames: Map<string, string>): Record<string, string> {
  const values: Record<string, string> = {}
  for (const el of directChildren(element, 'data')) {
    const key = el.getAttribute('key')
    if (!key) continue
    values[keyNames.get(key) ?? key] = el.textContent ?? ''
  }
  return values
}

// First finite coordinate found among the candidate attribute names. An empty
// <data> value is treated as absent: Number('') is 0, which would otherwise
// place the node at the origin instead of reporting a missing coordinate.
function pickGraphmlCoordinate(
  values: Record<string, string>,
  candidates: string[],
): number | undefined {
  for (const key of candidates) {
    const raw = values[key]
    if (raw === undefined || raw.trim() === '') continue
    const n = Number(raw)
    if (Number.isFinite(n)) return n
  }
  return undefined
}

/**
 * Convert GraphML text into a NiiVue connectome definition. Nodes need
 * world-space coordinates under attributes `X`/`Y`/`Z` (or lowercase
 * `x`/`y`/`z`); edges reference nodes by their GraphML `source`/`target` ids.
 * Throws with a clear message when the file is not parseable GraphML, has no
 * nodes, or has nodes without coordinates.
 */
export function graphmlToConnectome(text: string): GraphmlConnectome {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Could not parse GraphML: the file is not valid XML')
  }
  const graph = doc.getElementsByTagNameNS('*', 'graph')[0]
  if (!graph) {
    throw new Error('Could not parse GraphML: no <graph> element found')
  }

  const keyNames = readGraphmlKeyNames(doc)

  const nodes: ConnectomeNode[] = []
  const idToIndex = new Map<string, number>()
  for (const el of directChildren(graph, 'node')) {
    const id = el.getAttribute('id')
    if (!id) continue
    const values = readGraphmlData(el, keyNames)
    const x = pickGraphmlCoordinate(values, ['X', 'x'])
    const y = pickGraphmlCoordinate(values, ['Y', 'y'])
    const z = pickGraphmlCoordinate(values, ['Z', 'z'])
    if (x === undefined || y === undefined || z === undefined) {
      throw new Error(
        'GraphML node is missing X/Y/Z coordinates; cannot place the graph in 3D space',
      )
    }
    idToIndex.set(id, nodes.length)
    nodes.push({ name: values.name ?? id, x, y, z, colorValue: 1, sizeValue: 1 })
  }

  if (nodes.length === 0) {
    throw new Error('GraphML contains no nodes')
  }

  const edges: ConnectomeEdge[] = []
  for (const el of directChildren(graph, 'edge')) {
    const first = idToIndex.get(el.getAttribute('source') ?? '')
    const second = idToIndex.get(el.getAttribute('target') ?? '')
    if (first === undefined || second === undefined) continue
    edges.push({ first, second, colorValue: 1 })
  }

  // Uniform color values with nodeMin==nodeMax and edgeMin==edgeMax: this keeps
  // every node and edge visible (the default connectome thresholds would hide
  // edges whose value falls below edgeMin) and gives the graph one flat color.
  return {
    nodes,
    edges,
    nodeColormap: 'warm',
    nodeColormapNegative: 'winter',
    nodeMinColor: 1,
    nodeMaxColor: 1,
    nodeScale: 2,
    edgeColormap: 'warm',
    edgeColormapNegative: 'winter',
    edgeMin: 1,
    edgeMax: 1,
    edgeScale: 1,
  }
}

/**
 * Given a list of dropped/picked Files, returns one `addImage` message body
 * per logical image. For .mhd and .nhdr files, finds the paired `.raw` file in the
 * same list (by basename from the `ElementDataFile` or `data file` header field) and
 * attaches its bytes as `pairedData`. The paired `.raw` file is removed
 * from the result so it is not loaded as a separate image.
 */
export type ImageMessageBody = {
  // Omitted for load-error bodies (e.g. an oversized volume we refuse to read).
  data?: ArrayBuffer
  uri: string
  pairedData?: ArrayBuffer
  loadError?: string
}

export async function buildImageMessageBodies(
  files: File[],
): Promise<ImageMessageBody[]> {
  const byName = new Map<string, File>()
  for (const f of files) {
    byName.set(f.name.toLowerCase(), f)
  }

  // First pass: pre-read every .mhd and .nhdr header so we know which .raw files are
  // claimed as paired data, regardless of iteration order. This makes the
  // result independent of which file the user grabbed when dragging.
  const pairedDataByMhd = new Map<string, ArrayBuffer>()
  const claimedAsPair = new Set<string>()
  const mhdBuffers = new Map<string, ArrayBuffer>()
  const errorByMhd = new Map<string, string>()
  // Cache raw buffers by basename so two MHDs referencing the same .raw
  // don't double-read a potentially large file into memory.
  const rawBufferCache = new Map<string, ArrayBuffer>()
  for (const file of files) {
    if (!/\.(mhd|nhdr)$/i.test(file.name)) continue
    const data = await file.arrayBuffer()
    mhdBuffers.set(file.name.toLowerCase(), data)
    const text = new TextDecoder().decode(data)
    const match = text.match(/^(?:ElementDataFile\s*=|data ?file:)\s*(.+)$/im)
    const rawValue = match?.[1].trim().replace(/^["']|["']$/g, '') ?? ''
    if (!rawValue || rawValue.toUpperCase() === 'LOCAL') continue
    const basename = rawValue.replace(/\\/g, '/').split('/').pop() ?? ''
    const basenameKey = basename.toLowerCase()
    const pairedFile = byName.get(basenameKey)
    if (!pairedFile) {
      errorByMhd.set(
        file.name.toLowerCase(),
        `Missing paired data file "${basename}". This is a detached format — please drop or select ${file.name} together with ${basename}.`,
      )
      continue
    }
    let pairedData = rawBufferCache.get(basenameKey)
    if (!pairedData) {
      pairedData = await pairedFile.arrayBuffer()
      rawBufferCache.set(basenameKey, pairedData)
    }
    pairedDataByMhd.set(file.name.toLowerCase(), pairedData)
    claimedAsPair.add(basenameKey)
  }

  const bodies: ImageMessageBody[] = []
  for (const file of files) {
    const key = file.name.toLowerCase()
    if (claimedAsPair.has(key)) continue
    // Refuse NIfTI volumes whose uncompressed voxel data exceeds the ~2 GB
    // ArrayBuffer/texture ceiling. Peek only the header (decompressing just the
    // gzip prefix for .nii.gz) so we never read - let alone try to allocate -
    // the whole multi-GB file. See niivue/niivue-vscode#228.
    if (isNiftiName(file.name)) {
      let tooLarge: string | null = null
      try {
        const head = await file.slice(0, NIFTI_PEEK_BYTES).arrayBuffer()
        tooLarge = await niftiTooLargeWarning(head, file.name)
      } catch {
        // Couldn't peek the header (unusual) - fall through to a normal load.
      }
      if (tooLarge) {
        bodies.push({ uri: file.name, loadError: tooLarge })
        continue
      }
    }
    const data = mhdBuffers.get(key) ?? (await file.arrayBuffer())
    const loadError = errorByMhd.get(key)
    if (loadError) {
      bodies.push({ data, uri: file.name, loadError })
    } else {
      const pairedData = pairedDataByMhd.get(key)
      if (pairedData) {
        bodies.push({ data, uri: file.name, pairedData })
      } else {
        bodies.push({ data, uri: file.name })
      }
    }
  }
  return bodies
}

export interface ImageMetadata {
  nx: number
  ny: number
  nz: number
  nt: number
  dx: number
  dy: number
  dz: number
}

/**
 * Replacement for the removed per-image metadata accessor (NiiVue v1). Reads the
 * matrix size and voxel dimensions straight off the NIfTI header dims/pixDims
 * (1-based, matching the old return shape: nx,ny,nz,nt and dx,dy,dz). Returns an
 * empty object when there is no header (mirrors the old undefined-when-absent).
 */
export function getImageMetadata(vol?: NVImage): ImageMetadata | Record<string, never> {
  const h = vol?.hdr
  if (!h) return {}
  return {
    nx: h.dims[1],
    ny: h.dims[2],
    nz: h.dims[3],
    nt: h.dims[4],
    dx: h.pixDims[1],
    dy: h.pixDims[2],
    dz: h.pixDims[3],
  }
}

/** The voxel size as shown: the lengths of the affine's columns. */
export function voxelSize(affine: number[][]): number[] {
  return [0, 1, 2].map((col) =>
    Number(Math.hypot(affine[0][col], affine[1][col], affine[2][col]).toPrecision(6)),
  )
}

/**
 * Give the first of `volumes` this voxel size and origin, keeping its orientation.
 * The others stay where they are relative to it.
 */
export async function setVoxelSizeAndOrigin(
  nv: NiiVue,
  size: number[],
  origin: number[],
  volumes = nv.volumes.map((_, i) => i),
) {
  if (volumes.length === 0) return
  if (!size.every((s) => s > 0) || !origin.every(Number.isFinite)) return
  const affines = volumes.map((i) => nv.getVolumeAffine(i))
  const [a, b, c, start] = [0, 1, 2, 3].map((col) => affines[0].slice(0, 3).map((row) => row[col]))
  const cross = (u: number[], v: number[]) =>
    [0, 1, 2].map((i) => u[(i + 1) % 3] * v[(i + 2) % 3] - u[(i + 2) % 3] * v[(i + 1) % 3])
  const dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
  const inverse = [cross(b, c), cross(c, a), cross(a, b)]
  const determinant = dot(a, inverse[0])
  const axes = [a, b, c].map((axis, i) => axis.map((v) => (v * size[i]) / Math.hypot(...axis)))
  // From the first volume's old axes to its new ones.
  const move = (v: number[]) => {
    const voxel = inverse.map((row) => dot(row, v) / determinant)
    return [0, 1, 2].map((i) => dot(voxel, axes.map((axis) => axis[i])))
  }
  for (const [n, affine] of affines.entries()) {
    const columns = [0, 1, 2].map((col) => move(affine.slice(0, 3).map((row) => row[col])))
    columns.push(move(start.map((s, i) => affine[i][3] - s)).map((v, i) => v + origin[i]))
    const rows = [0, 1, 2].map((row) => columns.map((column) => column[row]))
    await nv.setVolumeAffine(volumes[n], [...rows, [0, 0, 0, 1]])
  }
}

/** Two significant digits; whole numbers from 100 on, which toPrecision writes as 1.0e+2. */
function formatSpacing(size: number): string {
  return size >= 99.5 ? size.toFixed(0) : size.toPrecision(2)
}

/**
 * Unit of the volume's voxel size and of positions in its scene, from the
 * spatial bits of the NIfTI header. TIFF volumes use µm. Unknown means mm.
 */
export function getSpatialUnit(vol?: NVImage): string {
  switch ((vol?.hdr?.xyzt_units ?? 0) & 0x07) {
    case 1:
      return 'm'
    case 3:
      return 'µm'
    default:
      return 'mm'
  }
}

export function getMetadataString(nv: NiiVue) {
  const meta = getImageMetadata(nv?.volumes?.[0])
  if (!('nx' in meta) || !meta.nx) {
    return ''
  }
  const matrixString = 'matrix size: ' + meta.nx + ' x ' + meta.ny + ' x ' + meta.nz
  const voxelString =
    'voxelsize: ' +
    formatSpacing(meta.dx) +
    ' x ' +
    formatSpacing(meta.dy) +
    ' x ' +
    formatSpacing(meta.dz) +
    ' ' +
    getSpatialUnit(nv.volumes[0])
  const timeString = meta.nt > 1 ? ', timepoints: ' + meta.nt : ''
  return matrixString + ', ' + voxelString + timeString
}

export function getNumberOfPoints(nv: NiiVue) {
  const mesh = nv?.meshes?.[0]
  // v1: mesh geometry is `positions` (flat x,y,z Float32Array); 3 floats per point.
  const matrixString = 'Number of Points: ' + mesh.positions.length / 3
  return matrixString
}

// Reorder an array by moving an item from one index to another
export function reorderImages<T>(array: T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex === toIndex) {
    return array
  }

  const result = [...array]
  const [movedItem] = result.splice(fromIndex, 1)
  result.splice(toIndex, 0, movedItem)
  return result
}

// Swap two items in place. Used by the "swap" drop zone (middle third of a
// Volume); semantically distinct from reorderImages, which is shift-based.
export function swapImages<T>(array: T[], i: number, j: number): T[] {
  if (i === j) return array
  const result = [...array]
  ;[result[i], result[j]] = [result[j], result[i]]
  return result
}
