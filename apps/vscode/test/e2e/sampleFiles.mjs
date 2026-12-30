import fs from 'node:fs'
import path from 'node:path'

/**
 * Voxel (i, j, k) of a sample volume holds i + 20 * j + 400 * k, with 5000 more
 * in the second series and 1 more in the follow-up.
 */
const [NX, NY, NZ] = [16, 16, 5]

function voxels(slices = [...Array(NZ).keys()], offset = 0) {
  const data = new Int16Array(NX * NY * slices.length)
  let at = 0
  for (const k of slices) {
    for (let j = 0; j < NY; j++) {
      for (let i = 0; i < NX; i++) {
        data[at++] = offset + i + 20 * j + 400 * k
      }
    }
  }
  return Buffer.from(data.buffer)
}

/** With `isFloat`, a float volume whose voxel (3, 4, 2) is NaN. */
function nifti({ isFloat = false, offset = 0 } = {}) {
  const header = Buffer.alloc(352)
  header.writeInt32LE(348, 0)
  ;[3, NX, NY, NZ, 1, 1, 1, 1].forEach((n, i) => header.writeInt16LE(n, 40 + 2 * i))
  header.writeInt16LE(isFloat ? 16 : 4, 70) // float32 or int16
  header.writeInt16LE(isFloat ? 32 : 16, 72)
  ;[1, 1, 1, 1].forEach((n, i) => header.writeFloatLE(n, 76 + 4 * i))
  header.writeFloatLE(352, 108)
  header.writeFloatLE(1, 112)
  header.writeInt16LE(1, 254) // sform
  ;[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0].forEach((n, i) => header.writeFloatLE(n, 280 + 4 * i))
  header.write('n+1\0', 344, 'latin1')
  if (!isFloat) {
    return Buffer.concat([header, voxels(undefined, offset)])
  }
  const data = new Float32Array(NX * NY * NZ).map((_, i) => i)
  data[3 + NX * (4 + NY * 2)] = NaN
  return Buffer.concat([header, Buffer.from(data.buffer)])
}

const MHD = `ObjectType = Image
NDims = 3
BinaryData = True
BinaryDataByteOrderMSB = False
TransformMatrix = 1 0 0 0 1 0 0 0 1
Offset = 0 0 0
ElementSpacing = 1 1 1
DimSize = ${NX} ${NY} ${NZ}
ElementType = MET_SHORT
ElementDataFile = volume.raw
`

/** One element in explicit VR little endian. */
function element(group, number, vr, value) {
  let bytes = value
  if (typeof value === 'number') {
    bytes = Buffer.alloc(2)
    bytes.writeUInt16LE(value)
  } else if (typeof value === 'string') {
    bytes = Buffer.from(value.length % 2 ? value + (vr === 'UI' ? '\0' : ' ') : value, 'latin1')
  }
  const isLong = vr === 'OW' || vr === 'OB'
  const head = Buffer.alloc(isLong ? 12 : 8)
  head.writeUInt16LE(group, 0)
  head.writeUInt16LE(number, 2)
  head.write(vr, 4, 'latin1')
  if (isLong) {
    head.writeUInt32LE(bytes.length, 8)
  } else {
    head.writeUInt16LE(bytes.length, 6)
  }
  return Buffer.concat([head, bytes])
}

function dicomSlice(k, series = 1) {
  const uid = (tail) => `1.2.826.0.1.3680043.8.498.${tail}`
  const mrImage = '1.2.840.10008.5.1.4.1.1.4'
  const meta = Buffer.concat([
    element(0x2, 0x1, 'OB', Buffer.from([0, 1])),
    element(0x2, 0x2, 'UI', mrImage),
    element(0x2, 0x3, 'UI', uid(`3.${series}.${k + 1}`)),
    element(0x2, 0x10, 'UI', '1.2.840.10008.1.2.1'),
  ])
  const metaLength = Buffer.alloc(4)
  metaLength.writeUInt32LE(meta.length)
  return Buffer.concat([
    Buffer.alloc(128),
    Buffer.from('DICM'),
    element(0x2, 0x0, 'UL', metaLength),
    meta,
    element(0x8, 0x8, 'CS', 'ORIGINAL\\PRIMARY\\M'),
    element(0x8, 0x16, 'UI', mrImage),
    element(0x8, 0x18, 'UI', uid(`3.${series}.${k + 1}`)),
    element(0x8, 0x20, 'DA', '20200101'),
    element(0x8, 0x30, 'TM', '120000'),
    element(0x8, 0x60, 'CS', 'MR'),
    element(0x8, 0x70, 'LO', 'Synthetic'),
    element(0x8, 0x103e, 'LO', 'series'),
    element(0x10, 0x10, 'PN', 'Synthetic'),
    element(0x18, 0x50, 'DS', '1'),
    element(0x18, 0x88, 'DS', '1'),
    element(0x20, 0xd, 'UI', uid('1')),
    element(0x20, 0xe, 'UI', uid(`2.${series}`)),
    element(0x20, 0x11, 'IS', String(series)),
    element(0x20, 0x12, 'IS', '1'),
    element(0x20, 0x13, 'IS', String(k + 1)),
    element(0x20, 0x32, 'DS', `0\\0\\${k}`),
    element(0x20, 0x37, 'DS', '1\\0\\0\\0\\1\\0'),
    element(0x20, 0x52, 'UI', uid('4')),
    element(0x28, 0x2, 'US', 1),
    element(0x28, 0x4, 'CS', 'MONOCHROME2'),
    element(0x28, 0x10, 'US', NY),
    element(0x28, 0x11, 'US', NX),
    element(0x28, 0x30, 'DS', '1\\1'),
    element(0x28, 0x100, 'US', 16),
    element(0x28, 0x101, 'US', 16),
    element(0x28, 0x102, 'US', 15),
    element(0x28, 0x103, 'US', 1),
    element(0x7fe0, 0x10, 'OW', voxels([k], 5000 * (series - 1))),
  ])
}

export function writeSampleFiles(workspace, outside) {
  fs.mkdirSync(path.join(workspace, 'series'), { recursive: true })
  fs.mkdirSync(path.join(workspace, 'two-series'))
  for (const [offset, visit] of ['baseline', 'followup'].entries()) {
    fs.mkdirSync(path.join(workspace, visit))
    fs.writeFileSync(path.join(workspace, visit, 'T1.nii'), nifti({ offset }))
  }
  fs.writeFileSync(path.join(workspace, 'nan.nii'), nifti({ isFloat: true }))
  fs.writeFileSync(path.join(workspace, 'volume.nii'), nifti())
  fs.writeFileSync(path.join(workspace, 'volume.mhd'), MHD)
  fs.writeFileSync(path.join(workspace, 'volume.raw'), voxels())
  for (let k = 0; k < NZ; k++) {
    fs.writeFileSync(path.join(workspace, 'series', `slice${k + 1}.dcm`), dicomSlice(k))
    for (const series of [1, 2]) {
      const name = `series${series}-slice${k + 1}.dcm`
      fs.writeFileSync(path.join(workspace, 'two-series', name), dicomSlice(k, series))
    }
  }
  fs.writeFileSync(outside, nifti())
}
