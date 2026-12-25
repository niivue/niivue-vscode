import { describe, expect, it, vi } from 'vitest'
import { ServerConnection } from '@jupyterlab/services'
import { needsTiles, openTiffSource } from './tiff'

const baseUrl = 'https://hub.example.org/user/me@example.org/'
const path = 'data/a #1%.OME.TIFF'
const root = baseUrl + 'neuroglancer-tiff/data/a%20%231%25.OME.TIFF/-/'
const file = baseUrl + 'files/data/a%20%231%25.OME.TIFF'
const signal = new AbortController().signal

// Zarr v3 with a 512 MiB level and an overview. The test serves individual
// 512 x 512 tiles without ever allocating the full level.
function store(key: string): Response {
  if (key === 'zarr.json') {
    const axes = ['y', 'x'].map((name) => ({ name, type: 'space', unit: 'micrometer' }))
    const datasets = [1, 8].map((scale, i) => ({
      path: String(i),
      coordinateTransformations: [{ type: 'scale', scale: [scale, scale] }],
    }))
    return Response.json({
      zarr_format: 3,
      node_type: 'group',
      attributes: { ome: { version: '0.5', multiscales: [{ axes, datasets }] } },
    })
  }
  if (key === '0/zarr.json' || key === '1/zarr.json') {
    const side = key.startsWith('0') ? 16384 : 2048
    return Response.json({
      zarr_format: 3,
      node_type: 'array',
      data_type: 'uint16',
      shape: [side, side],
      chunk_grid: { name: 'regular', configuration: { chunk_shape: [512, 512] } },
      chunk_key_encoding: { name: 'default', configuration: { separator: '/' } },
      fill_value: 0,
      codecs: [{ name: 'bytes', configuration: { endian: 'little' } }],
      attributes: {},
    })
  }
  if (/^[01]\/c\/\d+\/\d+$/.test(key)) {
    return new Response(new Uint16Array(512 * 512).fill(key.startsWith('0') ? 42 : 7))
  }
  return new Response(null, { status: 404 })
}

describe('TIFF streaming', () => {
  it('keeps small stacks in the volume viewer and never guesses an unknown TIFF is small', () => {
    expect(needsTiles(path, 32 * 1024)).toBe(false)
    expect(needsTiles(path, 64 * 1024 ** 2)).toBe(true)
    expect(needsTiles('a.tif', undefined)).toBe(true)
    expect(needsTiles('a.TIF', NaN)).toBe(true)
    expect(needsTiles('a.nii.gz', 512 * 1024 ** 2)).toBe(false)
  })

  it('reads the overview before a requested native tile through the Hub prefix', async () => {
    const keys: string[] = []
    const fetch = vi.fn(async (request: Request) => {
      const url = request.url.split('?')[0]
      expect(url.startsWith(root)).toBe(true)
      expect(request.headers.get('Authorization')).toBe('token test')
      const key = url.slice(root.length)
      keys.push(key)
      return store(key)
    })
    const settings = ServerConnection.makeSettings({ baseUrl, token: 'test', fetch })
    const source = await openTiffSource(path, settings, signal)
    try {
      const [native, overview] = source.manifest.levels
      await source.fetchTileBytes(overview, overview.tiles[0]!, 'preview')
      expect(keys).toContain('1/c/0/0')
      expect(keys.some((key) => key.startsWith('0/c/'))).toBe(false)
      const bytes = await source.fetchTileBytes(native, native.tiles[1]!, 'zoom')
      expect(bytes[0]).toBe(42)
      expect(keys.filter((key) => key.startsWith('0/c/'))).toEqual(['0/c/0/1'])
    } finally {
      source.dispose()
    }
  })

  it('requires byte ranges when a server has no tile provider', async () => {
    const ranges: string[] = []
    const cancel = vi.fn()
    const fetch = vi.fn(async (request: Request) => {
      const url = request.url.split('?')[0]
      if (url === root + 'zarr.json') {
        return new Response(null, { status: 404 })
      }
      expect(url).toBe(file)
      ranges.push(request.headers.get('Range') ?? '')
      return new Response(new ReadableStream({ cancel }))
    })
    const settings = ServerConnection.makeSettings({ baseUrl, fetch })
    await expect(openTiffSource(path, settings, signal)).rejects.toThrow(/range/i)
    expect(cancel).toHaveBeenCalled()
    expect(ranges.length).toBeGreaterThan(0)
    expect(ranges.every((value) => value.startsWith('bytes='))).toBe(true)
  })

  it.each([401, 403, 422, 500])('does not fall back after HTTP %i', async (status) => {
    const fetch = vi.fn(async () => new Response(null, { status }))
    const settings = ServerConnection.makeSettings({ baseUrl, fetch })
    await expect(openTiffSource(path, settings, signal)).rejects.toThrow(String(status))
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
