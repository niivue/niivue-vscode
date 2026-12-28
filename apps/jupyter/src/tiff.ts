import { URLExt } from '@jupyterlab/coreutils'
import { ServerConnection } from '@jupyterlab/services'
import { getFileUrl } from './url-utils'

const VOLUME_LIMIT = 64 * 1024 ** 2
const OPEN_RANGE_LIMIT = 32 * 1024 ** 2

/** The TIFF is readable, but not as a slide with an overview. */
export class NoPyramidError extends Error {}

export const isTiff = (path: string) => /\.tiff?$/i.test(path)

// Small stacks keep the volume viewer, including 3D rendering and overlays.
export function needsTiles(path: string, size?: number | null): boolean {
  return isTiff(path) && !(typeof size === 'number' && size >= 0 && size < VOLUME_LIMIT)
}

export async function openTiffSource(
  path: string,
  settings: ServerConnection.ISettings,
  signal: AbortSignal,
) {
  const base = new URL(settings.baseUrl, globalThis.location?.origin)
  const file = getFileUrl(base.href, path)
  const root = URLExt.join(base.href, 'neuroglancer-tiff', URLExt.encodeParts(path), '-/')
  // The TIFF reader samples contrast before reporting whether it found a pyramid.
  // Reserve each range before starting I/O so parallel reads share one limit.
  let openingBudget: number | null = OPEN_RANGE_LIMIT

  // Keep Jupyter's authentication on this server, including under a Hub prefix.
  const request = async (url: string, init?: RequestInit) => {
    if (url === file) {
      const range = new Headers(init?.headers).get('Range')
      const match = range?.match(/^bytes=(\d+)-(\d+)$/)
      const length = match ? Number(match[2]) - Number(match[1]) + 1 : 0
      if (!(length > 0 && length <= VOLUME_LIMIT)) {
        throw new NoPyramidError('This TIFF needs a smaller tile size or a TIFF tile service.')
      }
      if (openingBudget !== null) {
        openingBudget -= length
        if (openingBudget < 0) {
          throw new NoPyramidError(
            'TIFF preview exceeds 32 MiB. Create a coarser pyramid or enable a TIFF tile service.',
          )
        }
      }
    } else if (!new URL(url).href.startsWith(root)) {
      throw new Error('Cannot read a different file from a TIFF reference.')
    }
    const result = await ServerConnection.makeRequest(
      settings.baseUrl + url.slice(base.href.length),
      { ...init, signal: init?.signal ?? signal },
      settings,
    )
    if (url === file && result.ok && result.status !== 206) {
      await result.body?.cancel()
      throw new Error('This server does not support HTTP byte ranges. Enable a TIFF tile service.')
    }
    return result
  }

  // A TIFF tile provider can synthesize a pyramid even for a flat image.
  const metadata = root + 'zarr.json'
  const response = await request(metadata)
  if (response.status === 404) {
    await response.body?.cancel()
    // Ordinary Jupyter servers can serve tiled pyramids by byte range.
    const { TiffSlideSource } = await import('@niivue/nv-ext-tile/tiff')
    const flat = 'This TIFF needs a resolution pyramid or a TIFF tile service.'
    const source = await TiffSlideSource.fromUrl(file, { fetch: request, signal }).catch(
      (error) => {
        // The reader has no error type for images stored in strips.
        throw /no tiled pyramid/.test(error?.message) ? new NoPyramidError(flat) : error
      },
    )
    // Fitting a single-resolution slide would request every full-size tile.
    if (source.manifest.levels.length === 1 && !source.planes) {
      source.dispose()
      throw new NoPyramidError(flat)
    }
    openingBudget = null
    return source
  }
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw new Error(
      `TIFF tile service returned HTTP ${response.status}. ${error?.message ?? ''}`.trim(),
    )
  }
  const { ZarrSlideSource } = await import('@niivue/nv-ext-tile/zarr')
  return ZarrSlideSource.fromUrl(root, {
    signal,
    fetch: (url, init) =>
      url === metadata && !response.bodyUsed ? Promise.resolve(response) : request(url, init),
  })
}
