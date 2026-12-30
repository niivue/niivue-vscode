import { createNiftiHeader } from '@niivue/niivue'
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ExtendedNiivue } from '../events'
import { maskChecksums } from '../gui/mask'
import { createMaskKeeper } from '../gui/maskKeeper'

const postMessage = vi.fn()
const hdr = createNiftiHeader([3, 1, 1], [1, 1, 1], [], 2)
const viewer = (voxels: number[]) =>
  ({
    uri: 'https://host/T1w.nii.gz',
    drawingVolume: { img: Uint8Array.from(voxels), hdr },
    volumes: [
      {
        name: 'data/T1w.nii.gz',
        dimsRAS: [3, voxels.length, 1, 1],
        img2RASstart: [voxels.length - 1, 0, 0],
        img2RASstep: [-1, voxels.length, voxels.length],
      },
    ],
  }) as unknown as ExtendedNiivue
const masksSent = () =>
  postMessage.mock.calls.flatMap(([message]) => (message.type === 'unsavedMasks' ? [message] : []))
const sent = async (count: number) => {
  await vi.waitFor(() => expect(masksSent()).toHaveLength(count), 3000)
  return masksSent().pop()!
}
const pause = () => new Promise((resolve) => setTimeout(resolve, 700))

beforeEach(() => {
  postMessage.mockReset()
  vi.stubGlobal('vscode', { postMessage })
})
afterEach(() => vi.unstubAllGlobals())

it('hands over the mask once after quick strokes, and none once it is saved', async () => {
  const saved = new Set<number>()
  const keeper = createMaskKeeper((_, sum) => saved.has(sum))
  const nv = viewer([0, 2, 1])
  keeper.check(nv)
  keeper.check(nv)
  expect(await sent(1)).toEqual({
    type: 'unsavedMasks',
    body: {
      scene: 0,
      image: 'T1w.nii.gz',
      source: 'https://host/T1w.nii.gz',
      masks: [
        { filename: 'T1w_mask.nii.gz', mimeType: 'application/gzip', data: expect.any(String) },
      ],
    },
  })
  const file = gunzipSync(Buffer.from(masksSent().pop()!.body.masks[0].data, 'base64'))
  // In the order of the image, which runs the other way than the drawing.
  expect([file.length, ...file.subarray(352)]).toEqual([355, 1, 2, 0])
  keeper.check(nv)
  await pause()
  expect(masksSent()).toHaveLength(1)
  maskChecksums(nv).forEach((sum) => saved.add(sum))
  keeper.check(nv)
  expect((await sent(2)).body).toEqual({
    scene: 0,
    image: 'T1w.nii.gz',
    source: 'https://host/T1w.nii.gz',
    masks: [],
  })
})

it('hands over nothing for an empty mask', async () => {
  createMaskKeeper(() => false).check(viewer([0, 0, 0]))
  await pause()
  expect(masksSent()).toEqual([])
})

it('keeps the scenes apart', async () => {
  const keeper = createMaskKeeper(() => false)
  keeper.check(viewer([1]))
  keeper.check(viewer([1]))
  await sent(2)
  expect(masksSent().map(({ body }) => body.scene)).toEqual([0, 1])
})

it('tells the host at once that its copy is old, until it is not', async () => {
  const keeper = createMaskKeeper(() => false)
  const nv = viewer([1])
  const types = () => postMessage.mock.calls.map(([{ type }]) => type)
  keeper.check(nv)
  keeper.check(nv)
  expect(types()).toEqual(['maskCopyPending'])
  await pause()
  expect(types()).toEqual(['maskCopyPending', 'unsavedMasks', 'maskCopyDone'])
  keeper.check(nv)
  await pause()
  expect(types().slice(3)).toEqual(['maskCopyPending', 'maskCopyDone'])
})

it('hands over at once after a save', async () => {
  createMaskKeeper(() => false).check(viewer([1]), 0)
  await vi.waitFor(() => expect(masksSent()).toHaveLength(1), 400)
})
