import assert from 'node:assert/strict'
import type { SceneFile, SceneLocation, Vec3, ViewerCommands } from '../src'

/*
 * What every implementation of the viewer commands must do, whichever GUI or
 * transport is behind them. A test runner calls `run` of each case with the
 * commands of a viewer that has no scene open. An implementation without
 * `getDocument` or `on` leaves out the cases that need them.
 */

export interface ContractCase {
  name: string
  needs: (keyof ViewerCommands)[]
  run(commands: ViewerCommands): Promise<void>
}

const SIZE: Vec3 = [4, 5, 6]
const MILLIMETERS = 2
const MICROMETERS = 3

interface Nifti {
  name: string
  size?: Vec3
  frames?: number
  unit?: number
  value?: (file: Vec3, frame: number) => number
}

/** A voxel of the default file, in the order it stores. */
const fileValue = ([i, j, k]: Vec3, frame = 0) => i + 10 * j + 100 * k + 1000 * frame

/**
 * A small image in LPS order with voxels of 2 mm. The left posterior inferior
 * voxel, [0, 0, 0] in RAS order, lies at [0, 0, 0] mm.
 */
function nifti({
  name,
  size = SIZE,
  frames = 1,
  unit = MILLIMETERS,
  value = fileValue,
}: Nifti): SceneFile {
  const [nx, ny, nz] = size
  const spacing = unit === MICROMETERS ? 2000 : 2
  const data = new ArrayBuffer(352 + 2 * nx * ny * nz * frames)
  const view = new DataView(data)
  const floats = (offset: number, values: number[]) =>
    values.forEach((v, i) => view.setFloat32(offset + 4 * i, v, true))
  view.setInt32(0, 348, true)
  ;[frames > 1 ? 4 : 3, nx, ny, nz, frames, 1, 1, 1].forEach((v, i) =>
    view.setInt16(40 + 2 * i, v, true),
  )
  view.setInt16(70, 4, true) // datatype: int16
  view.setInt16(72, 16, true) // bits per voxel
  floats(76, [1, spacing, spacing, spacing, 1, 1, 1, 1])
  floats(108, [352, 1, 0]) // offset of the voxels, scale slope and intercept
  view.setUint8(123, unit)
  view.setInt16(254, 1, true) // sform_code
  floats(280, [-spacing, 0, 0, spacing * (nx - 1)])
  floats(296, [0, -spacing, 0, spacing * (ny - 1)])
  floats(312, [0, 0, spacing, 0])
  view.setUint32(344, 0x6e2b3100) // "n+1"
  let offset = 352
  for (let t = 0; t < frames; t++) {
    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++, offset += 2) {
          view.setInt16(offset, value([i, j, k], t), true)
        }
      }
    }
  }
  return { name, data }
}

/** What the default file holds at a voxel in RAS order. */
const valueAt = ([i, j, k]: Vec3) => fileValue([SIZE[0] - 1 - i, SIZE[1] - 1 - j, k])

function assertClose(actual: Vec3, expected: Vec3, message: string) {
  assert.ok(
    actual.every((value, i) => Math.abs(value - expected[i]!) < 0.01),
    `${message}: ${actual} instead of ${expected}`,
  )
}

export const viewerContract: ContractCase[] = [
  {
    name: 'an opened file can be used at once and is described',
    needs: ['openFiles', 'describeScenes'],
    async run(commands) {
      const scenes = await commands.openFiles([nifti({ name: 'one.nii' })])
      assert.equal(scenes.length, 1)
      const described = await commands.describeScenes()
      assert.deepEqual(described, [
        {
          scene: scenes[0],
          isActive: true,
          volumes: [{ name: 'one.nii', dims: SIZE }],
          meshes: [],
        },
      ])
    },
  },
  {
    name: 'a file that cannot be read is rejected with the reason',
    needs: ['openFiles'],
    async run(commands) {
      const broken = { name: 'broken.nii', data: new Uint8Array(400).fill(1).buffer }
      await assert.rejects(commands.openFiles([broken]), (error: Error) => error.message.length > 5)
    },
  },
  {
    name: 'a voxel is read in RAS order, counted from 0, and in millimeters',
    needs: ['openFiles', 'readVoxel'],
    async run(commands) {
      const [scene] = await commands.openFiles([nifti({ name: 'one.nii' })])
      const vox: Vec3 = [1, 3, 2]
      const byVoxel = await commands.readVoxel({ at: { vox } })
      assert.equal(byVoxel.scene, scene)
      assertClose(byVoxel.mm, [2, 6, 4], 'mm')
      assertClose(byVoxel.vox, vox, 'vox')
      assert.deepEqual(
        byVoxel.values.map(({ name, value }) => ({ name, value })),
        [{ name: 'one.nii', value: valueAt(vox) }],
      )
      assert.deepEqual(await commands.readVoxel(), byVoxel, 'the crosshair moved there')
      await commands.readVoxel({ at: { vox: [0, 0, 0] } })
      assert.deepEqual(await commands.readVoxel({ at: { mm: [2, 6, 4] } }), byVoxel)
    },
  },
  {
    name: 'a point outside the volume is rejected',
    needs: ['openFiles', 'readVoxel'],
    async run(commands) {
      await commands.openFiles([nifti({ name: 'one.nii' })])
      await assert.rejects(commands.readVoxel({ at: { vox: [4, 0, 0] } }))
      await assert.rejects(commands.readVoxel({ at: { mm: [0, 0, -9] } }))
    },
  },
  {
    name: 'a volume in micrometers is read in millimeters',
    needs: ['openFiles', 'readVoxel'],
    async run(commands) {
      await commands.openFiles([nifti({ name: 'small.nii', unit: MICROMETERS })])
      const location = await commands.readVoxel({ at: { mm: [2, 6, 4] } })
      assertClose(location.mm, [2, 6, 4], 'mm')
      assert.equal(location.values[0]?.value, valueAt([1, 3, 2]))
    },
  },
  {
    name: 'a volume with several frames tells which one was read',
    needs: ['openFiles', 'readVoxel', 'describeScenes'],
    async run(commands) {
      await commands.openFiles([nifti({ name: 'series.nii', frames: 3 })])
      const [scene] = await commands.describeScenes()
      assert.deepEqual(scene?.volumes[0]?.dims, [...SIZE, 3])
      const { values } = await commands.readVoxel({ at: { vox: [1, 1, 1] } })
      assert.equal(values[0]?.frame, 0)
      assert.equal(values[0]?.value, valueAt([1, 1, 1]))
    },
  },
  {
    name: 'an added file joins the scene and has no value outside its voxels',
    needs: ['openFiles', 'readVoxel'],
    async run(commands) {
      const [scene] = await commands.openFiles([nifti({ name: 'one.nii' })])
      const overlay = nifti({ name: 'overlay.nii', size: [2, 2, 2], value: () => 5 })
      assert.deepEqual(await commands.openFiles([overlay], { add: true, scene }), [scene])
      const inside = await commands.readVoxel({ at: { vox: [1, 1, 1] } })
      assert.deepEqual(
        inside.values.map(({ name, value }) => [name, value]),
        [
          ['one.nii', valueAt([1, 1, 1])],
          ['overlay.nii', 5],
        ],
      )
      const outside = await commands.readVoxel({ at: { vox: [3, 3, 3] } })
      assert.deepEqual(outside.values[1], { name: 'overlay.nii', value: null })
    },
  },
  {
    name: 'the view is set in part and returned whole',
    needs: ['openFiles', 'getView', 'setView'],
    async run(commands) {
      await commands.openFiles([nifti({ name: 'one.nii' })])
      let view = await commands.getView()
      const toggled = {
        crosshair: !view.crosshair,
        interpolation: !view.interpolation,
        colorbar: !view.colorbar,
        radiological: !view.radiological,
      }
      const changes = [
        ...(['axial', 'coronal', 'sagittal', 'render', 'multiplanar'] as const).map((slice) => ({
          slice,
        })),
        ...Object.entries(toggled).map(([key, value]) => ({ [key]: value })),
        { ...toggled, slice: 'axial' as const, crosshair: view.crosshair },
      ]
      for (const change of changes) {
        const expected = { ...view, ...change }
        view = await commands.setView(change)
        assert.deepEqual(view, expected)
        assert.deepEqual(await commands.getView(), expected)
      }
      await assert.rejects(commands.setView({ slice: 'top' as never }))
    },
  },
  {
    name: 'a scene must be named once several are open',
    needs: ['openFiles', 'describeScenes', 'readVoxel'],
    async run(commands) {
      const [first] = await commands.openFiles([nifti({ name: 'one.nii' })])
      const [second] = await commands.openFiles([nifti({ name: 'two.nii', value: () => 2 })])
      const scenes = await commands.describeScenes()
      await assert.rejects(commands.readVoxel({ scene: 'no such scene' }))
      if (scenes.length === 1) {
        // A GUI that shows one scene replaced what it held.
        assert.equal(scenes[0]?.scene, second)
        assert.deepEqual(
          scenes[0]?.volumes.map(({ name }) => name),
          ['two.nii'],
        )
        return
      }
      await assert.rejects(commands.readVoxel(), (error: Error) =>
        [first, second].every((scene) => error.message.includes(scene!)),
      )
      const read = async (scene?: string) => (await commands.readVoxel({ scene })).values[0]?.name
      assert.equal(await read(first), 'one.nii')
      assert.equal(await read(second), 'two.nii')
    },
  },
  {
    name: 'the name of a scene never stands for another image',
    needs: ['openFiles', 'describeScenes', 'readVoxel', 'setView'],
    async run(commands) {
      const [first] = await commands.openFiles([nifti({ name: 'one.nii' })])
      await commands.setView({ slice: 'coronal' }, { scene: first })
      const overlay = nifti({ name: 'overlay.nii' })
      assert.deepEqual(await commands.openFiles([overlay], { add: true, scene: first }), [first])

      const [second] = await commands.openFiles([nifti({ name: 'two.nii', value: () => 2 })])
      assert.notEqual(second, first)
      const { values } = await commands.readVoxel({ scene: second })
      assert.equal(values[0]?.name, 'two.nii')
      const isFirstOpen = (await commands.describeScenes()).some(({ scene }) => scene === first)
      if (isFirstOpen) {
        assert.equal((await commands.readVoxel({ scene: first })).values[0]?.name, 'one.nii')
      } else {
        await assert.rejects(commands.readVoxel({ scene: first }), /no scene/)
      }
    },
  },
  {
    name: 'a screenshot is a PNG no wider than asked for',
    needs: ['openFiles', 'screenshot'],
    async run(commands) {
      await commands.openFiles([nifti({ name: 'one.nii' })])
      const { data, mimeType, width, height } = await commands.screenshot({ maxWidth: 200 })
      assert.equal(mimeType, 'image/png')
      assert.deepEqual([...data.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47])
      const header = new DataView(data.buffer, data.byteOffset)
      assert.deepEqual([header.getUint32(16), header.getUint32(20)], [width, height])
      assert.ok(width > 0 && width <= 200 && height > 0)
      // An empty picture of this size takes a few hundred bytes.
      assert.ok(data.length > 1000, `${data.length} bytes`)
    },
  },
  {
    name: 'a saved scene opens as it was',
    needs: ['openFiles', 'getDocument', 'getView', 'setView', 'readVoxel'],
    async run(commands) {
      await commands.openFiles([nifti({ name: 'one.nii' })])
      const { interpolation, radiological } = await commands.getView()
      const view = await commands.setView({
        slice: 'coronal',
        interpolation: !interpolation,
        radiological: !radiological,
      })
      const document = new Uint8Array(await commands.getDocument())
      await commands.setView({ slice: 'axial', interpolation, radiological })
      const [scene] = await commands.openFiles([{ name: 'saved.nvd', data: document.buffer }])
      assert.deepEqual(await commands.getView({ scene }), view)
      const { values } = await commands.readVoxel({ scene, at: { vox: [1, 3, 2] } })
      assert.equal(values[0]?.value, valueAt([1, 3, 2]))
    },
  },
  {
    name: 'moves of the crosshair and edits are reported until disposed',
    needs: ['openFiles', 'readVoxel', 'setView', 'on'],
    async run(commands) {
      const locations: SceneLocation[] = []
      const edited: string[] = []
      const subscriptions = [
        commands.on('locationChanged', (location) => locations.push(location)),
        commands.on('documentChanged', ({ scene }) => edited.push(scene)),
      ]
      const [scene] = await commands.openFiles([nifti({ name: 'one.nii' })])
      assert.ok(edited.includes(scene!))
      const read = await commands.readVoxel({ at: { vox: [2, 1, 3] } })
      assert.deepEqual(locations.at(-1), read)
      edited.length = 0
      await commands.setView({ slice: 'sagittal' })
      assert.ok(edited.includes(scene!))
      subscriptions.forEach((subscription) => subscription.dispose())
      const count = locations.length
      await commands.readVoxel({ at: { vox: [0, 0, 0] } })
      assert.equal(locations.length, count)
    },
  },
]
