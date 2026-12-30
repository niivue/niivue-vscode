import type { GuiContext, ViewerGui } from '@niivue/viewer-gui'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from '../components/App'
import { useAppState, type AppProps } from '../components/AppProps'
import { activeMenu } from '../components/MenuElements'
import { saveFile, setFileSaver } from '../document'
import { ExtendedNiivue } from '../events'
import { GuiSwitch } from '../gui/GuiSwitch'
import { otherGuis, type GuiEntry } from '../gui/registry'
import { defaultSettings } from '../settings'

vi.mock('@niivue/niivue', () => ({
  default: class extends EventTarget {
    volumes = []
    meshes = []
    signals = []
    model = { clearAllGPUResources: vi.fn(), scene: {} }
    _eventListeners = {}
    canvas: HTMLCanvasElement | null = null
    async attachToCanvas(canvas: HTMLCanvasElement) {
      this.canvas = canvas
    }
    broadcastTo = vi.fn()
    cancelPendingFrame = vi.fn()
    destroy = vi.fn()
    drawScene = vi.fn()
  },
  SLICE_TYPE: { AXIAL: 0, CORONAL: 1, SAGITTAL: 2, MULTIPLANAR: 3, RENDER: 4 },
  DRAG_MODE: { slicer3D: 4, crosshair: 8 },
  SHOW_RENDER: { NEVER: 0, ALWAYS: 1, AUTO: 2 },
}))

let context: GuiContext<ExtendedNiivue> | undefined
const secondGui: ViewerGui<ExtendedNiivue> = {
  async mount(container, given) {
    context = given
    container.textContent = 'the second GUI'
    return {
      async unmount() {
        container.textContent = ''
        return given.scenes
      },
    }
  },
}
const second: GuiEntry = { id: 'second', label: 'Second', load: vi.fn(async () => secondGui) }

let appProps: AppProps
/** As the apps use it: nothing in here names a GUI. */
function AnApp() {
  appProps = useAppState(defaultSettings)
  return <GuiSwitch appProps={appProps} Page={App} />
}

const openFromMenu = async (label: string) => {
  fireEvent.click(screen.getByTestId('menu-overflow'))
  fireEvent.click(screen.getByTestId('menu-overflow-group-Experimental'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: label }))
  })
}

const showImage = async () => {
  const nv = new ExtendedNiivue({})
  Object.assign(nv, { key: 1, isNew: false, isLoaded: true, signals: [{}] })
  await act(async () => {
    appProps.nvArray.value = [nv]
  })
  return nv
}

beforeEach(() => {
  otherGuis.push(second)
  vi.mocked(second.load).mockClear()
  context = undefined
})

afterEach(() => {
  cleanup()
  otherGuis.pop()
  activeMenu.value = null
  setFileSaver(null)
})

it('offers a GUI of the registry in the menu of an app that does not know it', async () => {
  render(<AnApp />)
  expect(screen.queryByTestId('gui-host')).toBeNull()
  expect(second.load).not.toHaveBeenCalled()

  await openFromMenu('Second')
  await screen.findByText('the second GUI')
  expect(screen.queryByTestId('menu-overflow')).toBeNull()

  const back = screen.getByRole('button', { name: /Back to NiiVue/ })
  await vi.waitFor(() => expect(back).toHaveProperty('disabled', false))
  await act(async () => {
    fireEvent.click(back)
  })
  await screen.findByTestId('menu-overflow')
  expect(screen.queryByText('the second GUI')).toBeNull()
  expect(screen.queryByRole('button', { name: /Back to NiiVue/ })).toBeNull()

  await vi.waitFor(() =>
    expect(screen.getByTestId('gui-niivue').getAttribute('data-busy')).toBe('false'),
  )
  await openFromMenu('Second')
  await screen.findByText('the second GUI')
})

it('hands over the scenes of the app, which its page does not destroy', async () => {
  render(<AnApp />)
  const nv = await showImage()
  await openFromMenu('Second')
  await screen.findByText('the second GUI')
  expect(context!.scenes.viewers).toHaveLength(1)
  expect(context!.scenes.viewers[0]).toBe(nv)
  expect(nv.canvas).toBeNull()
  expect(appProps.nvArray.value).toEqual([])
  expect(nv.destroy).not.toHaveBeenCalled()
})

it('saves through the saver of the app, also after the way back', async () => {
  const saver = vi.fn(async () => 'saved')
  setFileSaver(saver)
  render(<AnApp />)
  await openFromMenu('Second')
  await screen.findByText('the second GUI')
  expect(await context!.saveFile(Uint8Array.of(1), 'a.nii', '')).toBe('saved')
  const back = screen.getByRole('button', { name: /Back to NiiVue/ })
  await vi.waitFor(() => expect(back).toHaveProperty('disabled', false))
  await act(async () => {
    fireEvent.click(back)
  })
  await screen.findByTestId('menu-overflow')
  expect(await saveFile(Uint8Array.of(1), 'b.nii', '')).toBe('saved')
  expect(saver).toHaveBeenCalledTimes(2)
})

it('keeps the app when a GUI cannot be loaded, and says so', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(second.load).mockRejectedValueOnce(new Error('offline'))
  render(<AnApp />)
  await openFromMenu('Second')
  await screen.findByText('Second could not be opened: offline')
  expect(screen.getByTestId('menu-overflow')).toBeTruthy()
})

it('returns to the app with its images when a GUI fails to start', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const canvas = document.createElement('canvas')
  const mount = vi.spyOn(secondGui, 'mount').mockImplementationOnce(async (_container, given) => {
    await given.scenes.viewers[0]!.attachToCanvas(canvas)
    throw new Error('no WebGL2')
  })
  render(<AnApp />)
  const nv = await showImage()
  await openFromMenu('Second')
  await screen.findByText('Second could not be opened: no WebGL2')
  await screen.findByTestId('menu-overflow')
  expect(appProps.nvArray.value).toEqual([nv])
  await vi.waitFor(() => expect(nv.canvas?.isConnected).toBe(true))
  expect(nv.canvas).not.toBe(canvas)
  expect(nv.destroy).not.toHaveBeenCalled()

  await openFromMenu('Second')
  await screen.findByText('the second GUI')
  expect(mount).toHaveBeenCalledTimes(2)
})

it('gives each image a canvas again when the app cannot hand them over', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  render(<AnApp />)
  const nv = await showImage()
  await vi.waitFor(() => expect(nv.canvas).not.toBeNull())
  const canvas = nv.canvas
  nv.loaded = Promise.reject(new Error('broken'))
  await openFromMenu('Second')
  await screen.findByText('Second could not be opened: broken')
  await screen.findByTestId('menu-overflow')
  expect(appProps.nvArray.value).toEqual([nv])
  await vi.waitFor(() => expect(nv.canvas?.isConnected).toBe(true))
  expect(nv.canvas).not.toBe(canvas)
  expect(nv.destroy).not.toHaveBeenCalled()
})

it('has no entry in an app that does not use the switch', () => {
  const Alone = () => <App appProps={useAppState(defaultSettings)} />
  render(<Alone />)
  expect(screen.queryByTestId('menu-overflow')).toBeNull()
})
