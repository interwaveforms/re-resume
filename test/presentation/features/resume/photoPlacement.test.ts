/** @file photoPlacement.test Printable bounds, whitespace selection and export-friendly raster sizing. */

import { describe, expect, it } from 'vitest'
import { DEFAULT_PAGE_SETUP } from '../../../../src/domain/resume/PageSetup'
import { asCanvasBlockId, asLayoutBlockId } from '../../../../src/domain/shared/branded-id'
import type { ProjectedBlock } from '../../../../src/presentation/canvas/canvasProjection'
import { fitPhoto, overlapsPhoto, photoArea, suggestPhoto } from '../../../../src/presentation/features/resume/photoPlacement'
import { photoRaster, preparePhoto } from '../../../../src/presentation/features/resume/photoRaster'

const setup = { ...DEFAULT_PAGE_SETUP, marginLeft: 50, marginTop: 40 }
const header: ProjectedBlock = {
  blockId: asLayoutBlockId('header'), role: 'entry', absolute: false, pageIndex: 0, columnIndex: 1,
  x: 50, y: 40, width: 450, height: 80, image: null,
  lines: [{
    x: 0, top: 5, text: 'Name', width: 200, height: 20,
    style: { fontFamily: 'Noto Sans SC', fontSize: 14, fontWeight: 700, lineHeight: 1.4 },
  }],
}

describe('photo placement', () => {
  it('uses the empty side of a centered header and excludes only the image being edited', () => {
    const area = photoArea(setup, [header], true)
    expect(area.occupied).toEqual([{ x: 175, y: 45, width: 200, height: 20 }])
    const first = suggestPhoto(area, 'portrait', 0.75)
    expect(first).toEqual({ x: 457, y: 40, width: 66, height: 88 })
    const block: ProjectedBlock = {
      ...header, ...first, blockId: asLayoutBlockId('free:portrait'), role: 'image', absolute: true, lines: [],
    }
    const occupied = photoArea(setup, [header, block], true)
    const second = suggestPhoto(occupied, 'portrait', 0.75)
    expect(overlapsPhoto(occupied, second)).toBe(false)
    expect(second).not.toEqual(first)
    expect(photoArea(setup, [header, block], true, asCanvasBlockId('portrait'))).toEqual(area)
  })

  it('finds space below a full-width paragraph and reserves the bottom right for QR codes', () => {
    const area = { ...photoArea(setup, [], false), occupied: [{ x: 50, y: 40, width: 473, height: 200 }] }
    expect(suggestPhoto(area, 'portfolio', 2)).toEqual({ x: 50, y: 246, width: 200, height: 100 })
    expect(suggestPhoto(area, 'qr', 1)).toEqual({ x: 451, y: 697, width: 72, height: 72 })
    const full = { ...area, occupied: [{ x: 50, y: 40, width: 473, height: 729 }] }
    expect(overlapsPhoto(full, suggestPhoto(full, 'portfolio', 2))).toBe(true)
  })

  it.each([0.05, 0.75, 1, 1.56, 20])('keeps a %s aspect ratio inside the printable bounds at both size limits', (ratio) => {
    const area = photoArea(setup, [], false)
    for (const width of [-1, 9999]) {
      const box = fitPhoto(area, ratio, { x: -5, y: 900, width })
      expect(box.width / box.height).toBeCloseTo(ratio)
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(8)
      expect(box.x).toBe(area.left)
      expect(box.x + box.width).toBeLessThanOrEqual(area.right)
      expect(box.y + box.height).toBeLessThanOrEqual(area.bottom)
    }
  })
})

describe('local image preparation', () => {
  it('crops only portraits, bounds the long edge and pads rather than cropping QR codes', () => {
    expect(photoRaster('portrait', 1200, 1200)).toEqual({ width: 810, height: 1080, drawWidth: 1080, drawHeight: 1080 })
    expect(photoRaster('portfolio', 2400, 1200)).toEqual({ width: 1080, height: 540, drawWidth: 1080, drawHeight: 540 })
    expect(photoRaster('qr', 400, 500)).toEqual({ width: 500, height: 500, drawWidth: 400, drawHeight: 500 })
    expect(() => photoRaster('portfolio', 10000, 10000)).toThrow(/像素/u)
    expect(() => photoRaster('portfolio', 1, 500)).toThrow(/过长/u)
  })

  it('rejects empty, oversized and unsupported files before decoding', async () => {
    await expect(preparePhoto(new File(['a'], 'x.svg', { type: 'image/svg+xml' }), 'portrait')).rejects.toThrow(/仅支持/u)
    await expect(preparePhoto(new File([], 'x.png', { type: 'image/png' }), 'portfolio')).rejects.toThrow(/不为空/u)
    const oversized = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'x.jpg', { type: 'image/jpeg' })
    await expect(preparePhoto(oversized, 'qr')).rejects.toThrow(/5 MB/u)
  })
})
