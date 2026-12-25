import { signal } from '@preact/signals'
import { act, cleanup, render } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ScalingBox } from '../components/ScalingBox'

vi.mock('@niivue/niivue', () => ({
  SLICE_TYPE: { AXIAL: 0, CORONAL: 1, SAGITTAL: 2, MULTIPLANAR: 3, RENDER: 4 },
}))

afterEach(cleanup)

describe('ScalingBox colormap list', () => {
  it('offers the continuous colormaps of a volume, not its label tables', () => {
    const nv = {
      volumes: [{ calMin: 0, calMax: 1, opacity: 1, colormap: 'gray' }],
      meshes: [],
      colormaps: ['gray', 'hot', 'freesurfer', 'itksnap'],
      colormapNames: vi.fn((kind?: string) => (kind === 'continuous' ? ['gray', 'hot'] : [])),
    }
    const { container } = render(
      <ScalingBox
        nvArraySelected={signal([nv])}
        selectedOverlayNumber={signal(0)}
        overlayMenu={signal(true)}
      />,
    )

    const options = [...container.querySelectorAll('select option')].map((o) => o.textContent)
    expect(options).toEqual(['symmetric', 'gray', 'hot'])
  })

  it('offers the label colors of a segmentation first', () => {
    const nv = {
      volumes: [
        {
          calMin: 0,
          calMax: 1,
          opacity: 1,
          colormap: 'freesurfer',
          hdr: { intent_code: 1002, intent_name: 'freesurfer' },
        },
      ],
      meshes: [],
      colormapNames: vi.fn(() => ['Gray']),
    }
    const { container } = render(
      <ScalingBox
        nvArraySelected={signal([nv])}
        selectedOverlayNumber={signal(0)}
        overlayMenu={signal(true)}
      />,
    )

    const options = [...container.querySelectorAll('select option')].map((o) => o.textContent)
    expect(options).toEqual(['freesurfer', 'symmetric', 'Gray'])
    expect(container.querySelector('select')!.value).toBe('freesurfer')
  })

  it("selects the overlay's colormap when NiiVue lists it capitalised", () => {
    const nv = {
      volumes: [
        { calMin: 0, calMax: 1, opacity: 1, colormap: 'gray' },
        { calMin: 0, calMax: 1, opacity: 1, colormap: 'redyell' },
      ],
      meshes: [],
      colormapNames: vi.fn(() => ['Gray', 'Redyell']),
    }
    const { container } = render(
      <ScalingBox
        nvArraySelected={signal([nv])}
        selectedOverlayNumber={signal(1)}
        overlayMenu={signal(true)}
      />,
    )

    expect(container.querySelector('select')!.value).toBe('Redyell')
  })

  it('selects symmetric for warm with a negative colormap', () => {
    const nv = {
      volumes: [
        { calMin: 0, calMax: 1, opacity: 1, colormap: 'gray' },
        { calMin: 0, calMax: 1, opacity: 1, colormap: 'warm', colormapNegative: 'winter' },
      ],
      meshes: [],
      colormapNames: vi.fn(() => ['Gray', 'Warm', 'Winter']),
    }
    const { container } = render(
      <ScalingBox
        nvArraySelected={signal([nv])}
        selectedOverlayNumber={signal(1)}
        overlayMenu={signal(true)}
      />,
    )

    expect(container.querySelector('select')!.value).toBe('symmetric')
  })
})

describe('ScalingBox without a layer to show', () => {
  const volume = (isColormapInverted = false) => ({
    calMin: 0,
    calMax: 1,
    opacity: 1,
    colormap: 'gray',
    isColormapInverted,
  })
  const tile = (key: number, volumes: any[], meshes: any[] = []) => ({
    key,
    volumes,
    meshes,
    colormapNames: () => ['Gray'],
  })

  it.each([
    ['no image', []],
    ['a surface without layers', [tile(1, [], [{ layers: [] }])]],
    ['an image that is still loading', [tile(1, [])]],
  ])('shows nothing for %s', (_, tiles) => {
    const { container } = render(
      <ScalingBox
        nvArraySelected={signal(tiles)}
        selectedOverlayNumber={signal(0)}
        overlayMenu={signal(true)}
      />,
    )
    expect(container.innerHTML).toBe('')
  })

  it('disappears when the image is closed', () => {
    const tiles = signal([tile(1, [volume()])])
    const { container } = render(
      <ScalingBox
        nvArraySelected={tiles}
        selectedOverlayNumber={signal(0)}
        overlayMenu={signal(true)}
      />,
    )
    expect(container.querySelector('select')).not.toBeNull()
    act(() => {
      tiles.value = []
    })
    expect(container.innerHTML).toBe('')
  })

  it('shows the inverted state of the layer it switches to', () => {
    const layer = signal(0)
    const { getByText } = render(
      <ScalingBox
        nvArraySelected={signal([tile(1, [volume(true), volume(false)])])}
        selectedOverlayNumber={layer}
        overlayMenu={signal(true)}
      />,
    )
    expect(getByText('Invert').className).toContain('bg-white')
    act(() => {
      layer.value = 1
    })
    expect(getByText('Invert').className).not.toContain('bg-white')
  })
})
