import { signal } from '@preact/signals'
import { describe, expect, it, vi } from 'vitest'
import { type AgentRequest, handleAgentRequest } from '../agent'
import type { AppProps } from '../components/AppProps'

function fakeNv(name = 'brain.nii', isLoaded = true) {
  return { isLoaded, loadError: '', volumes: [{ name, dimsRAS: [3, 4, 5, 6] }], meshes: [] }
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
    expect(await ask(appPropsWith([fakeNv()]), 'describeScenes')).toMatchObject({
      connection: 'c',
      id: 7,
      result: [{ volumes: [{ name: 'brain.nii', dims: [4, 5, 6] }] }],
    })
  })

  it('answers a command that fails with the reason', async () => {
    const { error } = await ask(appPropsWith([fakeNv(), fakeNv()]), 'readVoxel', {})
    expect(error).toContain('Several scenes are open')
  })

  it.each(['openFiles', 'toString'])('has no command %s', async (method) => {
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
    expect((await answer).result).toHaveLength(2)
  })

  it('tells why a file could not be read', async () => {
    const failed = { ...fakeNv('a.nii', false), volumes: [], loadError: 'Not an image' }
    const { result } = await ask(appPropsWith([failed]), 'whenLoaded')
    expect(result).toMatchObject([{ error: 'Not an image' }])
  })
})
