type Dimensions = readonly [width: number, height: number]

export const brandImageTypes = {
  logo: ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'],
  favicon: ['image/x-icon', 'image/png', 'image/svg+xml'],
}
export type BrandAssetKind = keyof typeof brandImageTypes
export const brandAssetId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/

function png(data: DataView): Dimensions | undefined {
  if (data.byteLength < 33 || data.getUint32(0) !== 0x89504e47 || data.getUint32(4) !== 0x0d0a1a0a ||
      data.getUint32(8) !== 13 || data.getUint32(12) !== 0x49484452) return

  let hasPixels = false
  for (let offset = 33; offset + 12 <= data.byteLength;) {
    const length = data.getUint32(offset)
    const chunk = data.getUint32(offset + 4)
    offset += 12 + length
    if (offset > data.byteLength) return
    if (chunk === 0x49444154 && length > 0) hasPixels = true // IDAT
    if (chunk === 0x49454e44) { // IEND
      if (length === 0 && offset === data.byteLength && hasPixels) return [data.getUint32(16), data.getUint32(20)]
      return
    }
  }
}

function jpeg(data: DataView): Dimensions | undefined {
  if (data.byteLength < 4 || data.getUint16(0) !== 0xffd8) return
  for (let offset = 2; offset + 4 <= data.byteLength;) {
    if (data.getUint8(offset++) !== 0xff) return
    while (offset < data.byteLength && data.getUint8(offset) === 0xff) offset++
    if (offset + 2 >= data.byteLength) return
    const marker = data.getUint8(offset++)
    if (marker === 0xda || marker === 0xd9) return
    const length = data.getUint16(offset)
    if (length < 2 || offset + length > data.byteLength) return
    if (length >= 8 && [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      return [data.getUint16(offset + 5), data.getUint16(offset + 3)]
    }
    offset += length
  }
}

function webp(data: DataView): Dimensions | undefined {
  if (data.byteLength < 25 || data.getUint32(0) !== 0x52494646 || data.getUint32(4, true) + 8 !== data.byteLength || data.getUint32(8) !== 0x57454250) return
  const chunk = data.getUint32(12), length = data.getUint32(16, true)
  if (length + 20 > data.byteLength) return
  if (chunk === 0x56503858 && length === 10) {
    return [(data.getUint32(24, true) & 0xffffff) + 1, (data.getUint32(26, true) >>> 8) + 1]
  }
  if (chunk === 0x5650384c && length >= 5 && data.getUint8(20) === 0x2f) {
    const size = data.getUint32(21, true)
    return [(size & 0x3fff) + 1, ((size >>> 14) & 0x3fff) + 1]
  }
  if (chunk === 0x56503820 && length >= 10 && data.getUint8(23) === 0x9d && data.getUint16(24) === 0x012a) {
    return [data.getUint16(26, true) & 0x3fff, data.getUint16(28, true) & 0x3fff]
  }
}

function ico(data: DataView): Dimensions | undefined {
  if (data.byteLength < 22 || data.getUint32(0) !== 0x00000100) return
  const count = data.getUint16(4, true), directoryEnd = 6 + 16 * count
  if (!count || directoryEnd >= data.byteLength) return
  for (let entry = 6; entry < directoryEnd; entry += 16) {
    const length = data.getUint32(entry + 8, true), offset = data.getUint32(entry + 12, true)
    if (length < 8 || offset < directoryEnd || offset + length > data.byteLength) return
    const image = new DataView(data.buffer, offset, length)
    if (!png(image) && ![12, 40, 52, 56, 108, 124].includes(image.getUint32(0, true))) return
  }
  return [data.getUint8(6) || 256, data.getUint8(7) || 256]
}

const dimensionsByType: Record<string, (view: DataView) => Dimensions | undefined> = {
  'image/png': png,
  'image/jpeg': jpeg,
  'image/webp': webp,
  'image/x-icon': ico,
}

export function matchesBrandImage(type: string, bytes: ArrayBuffer, square: boolean): boolean {
  if (!Object.hasOwn(dimensionsByType, type)) return false
  const size = dimensionsByType[type](new DataView(bytes))
  return Boolean(size && size[0] > 0 && size[1] > 0 && (!square || size[0] === size[1]))
}
