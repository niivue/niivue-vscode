import { signal } from '@preact/signals'
import { act, cleanup, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// jsdom has no WebGL; the canvas events stand in for the browser dropping a context.
vi.mock('@niivue/niivue', () => {
  class NiiVueGPU extends EventTarget {
    canvas: HTMLCanvasElement | null = null
    volumes: unknown[] = []
    meshes: unknown[] = []
    drawScene = vi.fn()
    destroy = vi.fn()
    attachToCanvas = vi.fn((canvas: HTMLCanvasElement) => {
      this.canvas = canvas
      return Promise.resolve()
    })
  }
  return {
    __esModule: true,
    default: NiiVueGPU,
    SLICE_TYPE: { AXIAL: 0, CORONAL: 1, SAGITTAL: 2, MULTIPLANAR: 3, RENDER: 4 },
    DRAG_MODE: { crosshair: 8 },
  }
})

import { NiiVueCanvas } from '../components/NiiVueCanvas'
import { destroyWithContext } from '../droppedContext'
import { ExtendedNiivue } from '../events'
import { defaultSettings } from '../settings'

const MESSAGE = 'Too many images open'

function openImages(n: number) {
  const nvs = Array.from({ length: n }, () => new ExtendedNiivue({}))
  const shared = {
    nvArray: signal(nvs),
    sliceType: signal(3),
    settings: signal({ ...defaultSettings }),
  }
  const { container } = render(
    <>
      {nvs.map((nv, i) => (
        <NiiVueCanvas key={i} nv={nv} width={100} height={100} {...(shared as any)} />
      ))}
    </>,
  )
  return { nvs, canvases: Array.from(container.querySelectorAll('canvas')) }
}

const fire = (canvas: HTMLCanvasElement, type: string) =>
  act(() => {
    canvas.dispatchEvent(new Event(type))
  })
const settle = () => act(() => void vi.advanceTimersByTime(1000))

describe('dropped graphics context', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('says that too many images are open when one of many loses its context', async () => {
    const { canvases } = openImages(17)
    await settle()
    expect(screen.queryByText(MESSAGE)).toBeNull()

    await fire(canvases[0], 'webglcontextlost')
    await settle()

    expect(screen.getAllByText(MESSAGE)).toHaveLength(1)
    expect(canvases[0].parentElement!.textContent).toContain(MESSAGE)
  })

  it('leaves a loss with few images open to the message of NiiVue', async () => {
    const { canvases } = openImages(3)
    await fire(canvases[0], 'webglcontextlost')
    await settle()
    expect(screen.queryByText(MESSAGE)).toBeNull()
  })

  it('leaves a graphics failure that hits every image to the message of NiiVue', async () => {
    const { canvases } = openImages(17)
    for (const canvas of canvases) await fire(canvas, 'webglcontextlost')
    await settle()
    expect(screen.queryByText(MESSAGE)).toBeNull()
  })

  it('takes the message away when the browser restores the context', async () => {
    const { canvases } = openImages(17)
    await fire(canvases[0], 'webglcontextlost')
    await settle()
    await fire(canvases[0], 'webglcontextrestored')
    expect(screen.queryByText(MESSAGE)).toBeNull()
  })

  it('follows the canvas that NiiVue puts in place when it rebuilds its view', async () => {
    const { nvs } = openImages(17)
    const canvas = document.createElement('canvas')
    nvs[0].dispatchEvent(new CustomEvent('viewAttached', { detail: { canvas } }))
    await fire(canvas, 'webglcontextlost')
    await settle()
    expect(screen.getAllByText(MESSAGE)).toHaveLength(1)
  })

  it('counts the images of the other viewers on the page', async () => {
    const otherOrigin = Object.defineProperty({}, '__niivueWorkingCanvases', {
      get() {
        throw new DOMException('Blocked', 'SecurityError')
      },
    })
    const other = { __niivueWorkingCanvases: { size: 16 } }
    vi.stubGlobal('parent', { length: 2, 0: otherOrigin, 1: other })
    const { canvases } = openImages(1)
    await fire(canvases[0], 'webglcontextlost')
    await settle()
    vi.unstubAllGlobals()
    expect(screen.getAllByText(MESSAGE)).toHaveLength(1)
  })

  it('does not count images that were closed', async () => {
    openImages(17)
    cleanup()
    const { canvases } = openImages(3)
    await fire(canvases[0], 'webglcontextlost')
    await settle()
    expect(screen.queryByText(MESSAGE)).toBeNull()
  })

  it('frees the context of a destroyed image after NiiVue has cleaned up', () => {
    const nv = new ExtendedNiivue({}) as any
    const loseContext = vi.fn(() => expect(nv.destroy).toHaveBeenCalled())
    nv.canvas = { getContext: () => ({ getExtension: () => ({ loseContext }) }) }
    destroyWithContext(nv)
    expect(loseContext).toHaveBeenCalledTimes(1)
  })
})
