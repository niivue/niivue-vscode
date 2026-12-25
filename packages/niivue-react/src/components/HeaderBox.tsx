import { useSignal } from '@preact/signals'
import { ExtendedNiivue } from '../events'
import { useImmediateSignalEffect } from '../hooks/useImmediateSignalEffect'
import { setVoxelSizeAndOrigin, voxelSize } from '../utility'

type HeaderInfo = {
  size: number[]
  origin: number[]
}

export const HeaderBox = (props: any) => {
  const { nvArraySelected, nvArray, visible } = props

  const headerInfo = useSignal({ size: [1, 1, 1], origin: [0, 0, 0] } as HeaderInfo)

  // Re-read the header each time the box opens, dropping edits that were not applied.
  useImmediateSignalEffect(() => {
    if (visible && !visible.value) return
    if (nvArraySelected.value.length > 0 && nvArraySelected.value[0]?.volumes?.[0]) {
      const hdr = nvArraySelected.value[0].volumes[0].hdr
      headerInfo.value = {
        size: voxelSize(hdr.affine),
        origin: [hdr.affine[0][3], hdr.affine[1][3], hdr.affine[2][3]],
      }
    }
  })

  const applyHeader = async () => {
    const { size, origin } = headerInfo.value
    await Promise.all(
      nvArraySelected.value.map((nv: ExtendedNiivue) =>
        setVoxelSizeAndOrigin(nv, size, origin),
      ),
    )
    nvArray.value = [...nvArray.value]
  }

  // After the hooks, so every render calls the same hooks in the same order.
  if (visible && !visible.value) return null

  return (
    <div className="absolute grid grid-cols-2 left-80 top-12 bg-gray-500 rounded-md z-50 space-y-1 space-x-1 p-1">
      <div>Size</div>
      <div>Origin</div>
      <div>
        <input
          className="bg-gray-600 w-16 border-2 border-gray-600 rounded-md"
          type="number"
          min="0"
          value={headerInfo.value.size[0]}
          onChange={(e: any) => (headerInfo.value.size[0] = parseFloat(e.target.value))}
        />
      </div>
      <div>
        <input
          className="bg-gray-600 w-16 border-2 border-gray-600 rounded-md"
          type="number"
          value={headerInfo.value.origin[0]}
          onChange={(e: any) => (headerInfo.value.origin[0] = parseFloat(e.target.value))}
        />
      </div>
      <div>
        <input
          className="bg-gray-600 w-16 border-2 border-gray-600 rounded-md"
          type="number"
          min="0"
          value={headerInfo.value.size[1]}
          onChange={(e: any) => (headerInfo.value.size[1] = parseFloat(e.target.value))}
        />
      </div>
      <div>
        <input
          className="bg-gray-600 w-16 border-2 border-gray-600 rounded-md"
          type="number"
          value={headerInfo.value.origin[1]}
          onChange={(e: any) => (headerInfo.value.origin[1] = parseFloat(e.target.value))}
        />
      </div>
      <div>
        <input
          className="bg-gray-600 w-16 border-2 border-gray-600 rounded-md"
          type="number"
          min="0"
          value={headerInfo.value.size[2]}
          onChange={(e: any) => (headerInfo.value.size[2] = parseFloat(e.target.value))}
        />
      </div>
      <div>
        <input
          className="bg-gray-600 w-16 border-2 border-gray-600 rounded-md"
          type="number"
          value={headerInfo.value.origin[2]}
          onChange={(e: any) => (headerInfo.value.origin[2] = parseFloat(e.target.value))}
        />
      </div>
      <button
        className="bg-gray-600 border-2 border-gray-600 rounded-md w-16"
        onClick={applyHeader}
      >
        Set
      </button>
      <br />
      <button
        className="bg-gray-600 border-2 border-gray-600 rounded-md w-16"
        onClick={() => (visible.value = false)}
      >
        Close
      </button>
    </div>
  )
}
