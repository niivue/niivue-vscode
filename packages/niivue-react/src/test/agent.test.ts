import { signal } from '@preact/signals'
import { describe, expect, it, vi } from 'vitest'
import { type AgentRequest, handleAgentRequest } from '../agent'
import type { AppProps } from '../components/AppProps'
import { shownElsewhere } from '../gui/activeSceneCommands'

function fakeNv(name = 'brain.nii', isLoaded = true) {
  const volume = { name, dimsRAS: [3, 4, 5, 6] }
  return {
    uri: `file:///ws/${name}`,
    uriItem: volume,
    isLoaded,
    loadError: '',
    volumes: [volume],
    meshes: [],
  }
}

function appPropsWith(nvs: unknown[]): AppProps {
  return { nvArray: signal(nvs), selection: signal([]) } as unknown as AppProps
}

async function ask(appProps: AppProps, method: string, ...args: unknown[]): Promise<any> {
  const post = vi.fn()
  const request = { connection: 'c', id: 7, method, args } as AgentRequest
  await handleAgentRequest(request, appProps, post)
  expect(post).toHaveBeenCalledTimes(1)
  return post.mock.calls[0][0]
}

describe('handleAgentRequest', () => {
  it('answers with the connection and id of the request', async () => {
    expect(await ask(appPropsWith([fakeNv()]), 'listScenes')).toMatchObject({
      connection: 'c',
      id: 7,
      result: {
        scenes: [
          { uri: 'file:///ws/brain.nii', volumes: [{ name: 'brain.nii', dims: [4, 5, 6] }] },
        ],
        loading: 0,
      },
    })
  })

  it('reaches the scene that another GUI shows', async () => {
    shownElsewhere.nv = { ...fakeNv(), signals: [] } as unknown as typeof shownElsewhere.nv
    for (const method of ['listScenes', 'whenLoaded']) {
      const { result } = await ask(appPropsWith([]), method)
      expect(result.scenes).toMatchObject([{ uri: 'file:///ws/brain.nii', isActive: true }])
      expect(result.loading).toBe(0)
    }
    shownElsewhere.nv = null
  })

  it('answers a command that fails with the reason', async () => {
    const { error } = await ask(appPropsWith([fakeNv(), fakeNv()]), 'readVoxel', {})
    expect(error).toContain('Several scenes are open')
  })

  it('counts the tiles that have no image yet', async () => {
    const failed = { ...fakeNv('c.nii', false), loadError: 'Not an image' }
    const appProps = appPropsWith([fakeNv('a.nii'), fakeNv('b.nii', false), failed])
    const { result } = await ask(appProps, 'listScenes')
    expect(result.scenes.map(({ uri }: any) => uri)).toEqual([
      'file:///ws/a.nii',
      'file:///ws/c.nii',
    ])
    expect(result.loading).toBe(1)
  })

  it('gives a file of the folder for every series of it', async () => {
    const first = { ...fakeNv(), uri: ['file:///ws/dcm/1.dcm', 'file:///ws/dcm/2.dcm'] }
    const further = { ...fakeNv(), uri: 'dcm_2.nii', seriesOf: 'file:///ws/dcm/1.dcm' }
    const single = { ...fakeNv(), uri: ['file:///ws/one/1.dcm'] }
    const { result } = await ask(appPropsWith([first, further, single, fakeNv()]), 'listScenes')
    expect(
      result.scenes.map(({ uri, isSeries, isWholeFolder }: any) => [uri, isSeries, isWholeFolder]),
    ).toEqual([
      ['file:///ws/dcm/1.dcm', true, true],
      ['file:///ws/dcm/1.dcm', true, false],
      ['file:///ws/one/1.dcm', true, true],
      ['file:///ws/brain.nii', false, false],
    ])
  })

  it('leaves out the address while another image is the first', async () => {
    const nv = { ...fakeNv(), uri: ['file:///ws/dcm/1.dcm'] }
    const [a] = nv.volumes
    const b = { ...a, name: 'b.nii' }
    const known = { uri: 'file:///ws/dcm/1.dcm', isSeries: true, isWholeFolder: true }
    const unknown = { uri: '', isSeries: false, isWholeFolder: false }
    for (const [volumes, source] of [
      [[a], known],
      [[a, b], known],
      [[b], unknown],
      [[b, a], unknown],
      [[a, b], known],
    ] as const) {
      nv.volumes = [...volumes]
      const { result } = await ask(appPropsWith([nv]), 'listScenes')
      expect(result.scenes).toMatchObject([source])
    }
  })

  it('does not take one file with several volumes for its folder', async () => {
    const compared = { ...fakeNv(), uri: 'file:///ws/dcm/1.dcm' }
    const further = { ...fakeNv(), uri: 'dcm_2.nii', seriesOf: 'file:///ws/dcm/1.dcm' }
    const { result } = await ask(appPropsWith([compared, further]), 'listScenes')
    expect(result.scenes.some(({ isWholeFolder }: any) => isWholeFolder)).toBe(false)
  })

  it('names values that JSON would turn into null', async () => {
    const values = [NaN, -Infinity, 0].map((value, i) => ({
      id: `${i}`,
      name: '',
      value,
      vox: [0, 0, 0],
    }))
    const outside = { id: '0', name: '', value: 0, vox: [9, 0, 0] }
    let report = (_: unknown) => {}
    const nv = {
      ...fakeNv(),
      volumes: values.map(({ id }) => ({ id, name: '', dimsRAS: [3, 4, 5, 6] })),
      addEventListener: (_: string, cb: typeof report) => (report = cb),
      removeEventListener: () => {},
      createOnLocationChange: () =>
        report({ detail: { mm: [0, 0, 0], vox: [0, 0, 0], values: [...values, outside] } }),
    }
    const { result } = await ask(appPropsWith([nv]), 'readVoxel', {})
    expect(result.values.map(({ value }: any) => value)).toEqual(['NaN', '-Infinity', 0, null])
  })

  it.each(['openFiles', 'describeScenes', 'toString'])('has no command %s', async (method) => {
    expect((await ask(appPropsWith([]), method)).error).toBe(`The viewer has no command ${method}`)
  })
})

describe('whenLoaded', () => {
  const replace = (appProps: AppProps, nvs: unknown[]) => {
    appProps.nvArray.value = nvs as typeof appProps.nvArray.value
  }

  it('waits for the file, and for a series that follows it', async () => {
    const appProps = appPropsWith([])
    const done = vi.fn()
    const answer = ask(appProps, 'whenLoaded').finally(done)
    replace(appProps, [fakeNv('a.nii', false)])
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(done).not.toHaveBeenCalled()
    replace(appProps, [fakeNv('a.nii')])
    await new Promise((resolve) => setTimeout(resolve, 20))
    replace(appProps, [fakeNv('a.nii'), fakeNv('b.nii', false)])
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(done).not.toHaveBeenCalled()
    replace(appProps, [fakeNv('a.nii'), fakeNv('b.nii')])
    expect((await answer).result.scenes).toHaveLength(2)
  })

  it('tells why a file could not be read', async () => {
    const failed = { ...fakeNv('a.nii', false), volumes: [], loadError: 'Not an image' }
    const { result } = await ask(appPropsWith([failed]), 'whenLoaded')
    expect(result.scenes).toMatchObject([{ error: 'Not an image' }])
  })
})
