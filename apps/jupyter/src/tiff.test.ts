import { describe, expect, it, vi } from 'vitest'
import { ServerConnection } from '@jupyterlab/services'
import { NVSlide } from '@niivue/niivue'
import { slideStatus, trackFailedTiles } from './slide'
import { needsTiles, NoPyramidError, openTiffSource } from './tiff'

const baseUrl = 'https://hub.example.org/user/me@example.org/'
const path = 'data/a #1%.OME.TIFF'
const root = baseUrl + 'neuroglancer-tiff/data/a%20%231%25.OME.TIFF/-/'
const file = baseUrl + 'files/data/a%20%231%25.OME.TIFF'
const signal = new AbortController().signal

// Zarr v3 with a 512 MiB level and an overview. The test serves individual
// 512 x 512 tiles without ever allocating the full level.
function store(key: string, overviewSize = 2048): Response {
  if (key === 'zarr.json') {
    const axes = ['y', 'x'].map((name) => ({ name, type: 'space', unit: 'micrometer' }))
    const datasets = [1, 16384 / overviewSize].map((scale, i) => ({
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
    const side = key.startsWith('0') ? 16384 : overviewSize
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

// One 8192 x 8192 uint16 level, uncompressed in 16 tiles of 2048 x 2048 or in
// 16 strips of 512 rows, which hold as many bytes.
// Serve its directory and synthesize the pixels only for requested ranges.
function flatTiff(layout: 'tiles' | 'strips') {
  const tileBytes = 2048 * 2048 * 2
  const header = new DataView(new ArrayBuffer(512))
  const size = header.byteLength + 16 * tileBytes
  header.setUint16(0, 0x4949)
  header.setUint16(2, 42, true)
  header.setUint32(4, 8, true)
  const tags = [
    [256, 4, 8192],
    [257, 4, 8192],
    [258, 3, 16],
    [259, 3, 1],
    [262, 3, 1],
    [277, 3, 1],
    [284, 3, 1],
    ...(layout === 'tiles'
      ? [
          [322, 4, 2048],
          [323, 4, 2048],
          [324, 4, 256, 16],
          [325, 4, 320, 16],
        ]
      : [
          [273, 4, 256, 16],
          [278, 4, 512],
          [279, 4, 320, 16],
        ]),
  ].sort(([a], [b]) => a - b)
  header.setUint16(8, tags.length, true)
  tags.forEach(([tag, type, value, count = 1], i) => {
    const pos = 10 + i * 12
    header.setUint16(pos, tag, true)
    header.setUint16(pos + 2, type, true)
    header.setUint32(pos + 4, count, true)
    header.setUint32(pos + 8, value, true)
  })
  for (let i = 0; i < 16; i++) {
    header.setUint32(256 + 4 * i, header.byteLength + i * tileBytes, true)
    header.setUint32(320 + 4 * i, tileBytes, true)
  }

  let transferred = 0
  const fetch = async (request: Request) => {
    if (request.url.split('?')[0] === root + 'zarr.json') {
      return new Response(null, { status: 404 })
    }
    expect(request.url.split('?')[0]).toBe(file)
    const [start, end] = request.headers.get('Range')!.slice(6).split('-').map(Number)
    const last = Math.min(end, size - 1)
    const bytes = new Uint8Array(last - start + 1)
    if (start === 0) {
      bytes.set(new Uint8Array(header.buffer))
    }
    transferred += bytes.length
    return new Response(bytes, {
      status: 206,
      headers: { 'Content-Range': `bytes ${start}-${last}/${size}` },
    })
  }
  return { fetch, bytes: () => transferred }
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

  it('warns when only the center fits and clears the warning on zoom', async () => {
    const fetch = async (request: Request) =>
      store(request.url.split('?')[0].slice(root.length), 8192)
    const settings = ServerConnection.makeSettings({ baseUrl, fetch })
    const source = await openTiffSource(path, settings, signal)
    const slide = NVSlide.fromSource(source, { maxCacheBytes: 64 * 1024 ** 2 })
    const screen = { widthCss: 800, heightCss: 800 }
    try {
      slide.fitToScreen(screen)
      slide.requestVisibleTiles(screen)
      expect(slideStatus(slide, new Set())).toContain('Only the center')
      slide.zoomBy(16, 400, 400, screen)
      slide.requestVisibleTiles(screen)
      expect(slideStatus(slide, new Set())).toContain('Drag to pan')
    } finally {
      slide.dispose()
    }
  })

  it('reports failed tiles only until the automatic retry loads them', async () => {
    let failing = false
    const fetch = async (request: Request) => {
      const key = request.url.split('?')[0].slice(root.length)
      return failing && key.startsWith('0/c/') ? new Response(null, { status: 500 }) : store(key)
    }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const settings = ServerConnection.makeSettings({ baseUrl, fetch })
    const slide = NVSlide.fromSource(await openTiffSource(path, settings, signal))
    const failed = trackFailedTiles(slide)
    failing = true
    const screen = { widthCss: 800, heightCss: 800 }
    const status = () => {
      slide.requestVisibleTiles(screen)
      return slideStatus(slide, failed)
    }
    try {
      slide.fitToScreen(screen)
      slide.zoomBy(128, 400, 400, screen)
      expect(status()).toContain('Drag to pan')
      await vi.waitFor(() => expect(status()).toContain('failed to load'), 5000)
      expect(status()).not.toMatch(/reopen/i)
      failing = false
      await vi.waitFor(() => expect(status()).toContain('Drag to pan'), 5000)
      expect(slide.stats.failures).toBeGreaterThan(0)
    } finally {
      slide.dispose()
      vi.restoreAllMocks()
    }
  }, 15000)

  it('reports a cached tile that lacks a channel shown later', () => {
    const channels = [{ visible: true }, { visible: true }]
    const slide = {
      channels,
      lastVisibleTiles: { tiles: [{ key: 'a' }] },
      cachedTile: () => ({ channels: [0] }),
    } as unknown as NVSlide
    const failed = new Set(['a'])
    expect(slideStatus(slide, failed)).toContain('failed to load')
    channels[1].visible = false
    expect(slideStatus(slide, failed)).toContain('Drag to pan')
  })

  it.each(['tiles', 'strips'] as const)(
    'bounds all sampling reads together before rejecting a flat TIFF in %s',
    async (layout) => {
      const tiff = flatTiff(layout)
      const settings = ServerConnection.makeSettings({ baseUrl, fetch: tiff.fetch })
      const error = await openTiffSource(path, settings, signal).catch((error) => error)
      expect(error).toBeInstanceOf(NoPyramidError)
      expect(error.message).toMatch(/tile service/i)
      expect(tiff.bytes()).toBeGreaterThan(0)
      expect(tiff.bytes()).toBeLessThanOrEqual(32 * 1024 ** 2)
    },
  )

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
    const error = await openTiffSource(path, settings, signal).catch((error) => error)
    expect(error.message).toContain(String(status))
    expect(error).not.toBeInstanceOf(NoPyramidError)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
