/**
 * @file photoPlacement
 * @description Fit an aspect-locked image to printable page coordinates. Search
 * the spaces beside real text lines rather than treating a full-width text block
 * as solid. Absolute blocks reserve their whole frame. No document mutations.
 */

import type { CanvasBox } from '../../../application/resume/addCanvasBlock'
import { CANVAS_BLOCK_MIN_SIZE } from '../../../domain/resume/CanvasLayout'
import { pageHeight, pageWidth, type PageSetup } from '../../../domain/resume/PageSetup'
import type { CanvasBlockId } from '../../../domain/shared/branded-id'
import type { ProjectedBlock } from '../../canvas/canvasProjection'
import type { PhotoPurpose } from './photoRaster'

export interface PhotoArea {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly occupied: readonly CanvasBox[]
}

const GAP = 6

export function photoArea(
  page: PageSetup, blocks: readonly ProjectedBlock[], centeredHeader: boolean, exclude?: CanvasBlockId,
): PhotoArea {
  const occupied: CanvasBox[] = []
  for (const block of blocks) {
    if (exclude && block.blockId === `free:${exclude}`) continue
    if (block.absolute) {
      occupied.push(block)
      continue
    }
    const centered = centeredHeader && block.blockId === 'header'
    for (const line of block.lines) {
      if (!line.text.trim()) continue
      occupied.push({
        x: block.x + (centered ? (block.width - line.width) / 2 : block.symbol ? 0 : line.x),
        y: block.y + line.top,
        width: line.width + (block.symbol ? line.x : 0),
        height: line.height,
      })
    }
  }
  return {
    left: Math.ceil(page.marginLeft), top: Math.ceil(page.marginTop),
    right: Math.floor(pageWidth(page) - page.marginRight), bottom: Math.floor(pageHeight(page) - page.marginBottom),
    occupied,
  }
}

export function widthRange(area: PhotoArea, ratio: number) {
  const min = Math.ceil(CANVAS_BLOCK_MIN_SIZE * Math.max(1, ratio))
  const max = Math.floor(Math.min(area.right - area.left, (area.bottom - area.top) * ratio))
  return { min, max }
}

export function fitPhoto(area: PhotoArea, ratio: number, input: Pick<CanvasBox, 'width' | 'x' | 'y'>): CanvasBox {
  const { min, max } = widthRange(area, ratio)
  const width = Math.min(max, Math.max(min, input.width))
  const height = width / ratio
  return {
    width, height,
    x: Math.max(area.left, Math.min(input.x, area.right - width)),
    y: Math.max(area.top, Math.min(input.y, area.bottom - height)),
  }
}

export function overlapsPhoto(area: PhotoArea, box: CanvasBox): boolean {
  return area.occupied.some((item) =>
    item.x < box.x + box.width && box.x < item.x + item.width &&
    item.y < box.y + box.height && box.y < item.y + item.height,
  )
}

/** The first free rectangle in each row starts at a margin or an obstacle's edge. */
function findSpace(area: PhotoArea, box: CanvasBox, purpose: PhotoPurpose): CanvasBox | null {
  const { left, right, top, bottom } = area
  const { width, height } = box
  const bottomUp = purpose === 'qr'
  const fromLeft = purpose === 'portfolio'
  const rows = area.occupied.map((item) => bottomUp
    ? Math.floor(item.y - GAP - height)
    : Math.ceil(item.y + item.height + GAP))
  const start = bottomUp ? Math.floor(bottom - height) : top
  const candidates = [...new Set([start, ...rows])].sort((a, b) => bottomUp ? b - a : a - b)
  // A work sample fits naturally underneath the last paragraph when there is room.
  if (fromLeft) candidates.unshift(Math.max(start, ...rows))
  const obstacles = [...area.occupied].sort((a, b) => fromLeft ? a.x - b.x : b.x + b.width - a.x - a.width)
  for (const y of candidates) {
    if (y < top || y + height > bottom) continue
    let x = fromLeft ? left : right - width
    for (const item of obstacles) {
      if (y + height + GAP <= item.y || y >= item.y + item.height + GAP) continue
      if (x + width + GAP <= item.x || x >= item.x + item.width + GAP) continue
      x = fromLeft ? Math.ceil(item.x + item.width + GAP) : Math.floor(item.x - width - GAP)
    }
    if (x >= left && x + width <= right) return { x, y, width, height }
  }
  return null
}

export function suggestPhoto(area: PhotoArea, purpose: PhotoPurpose, ratio: number, width?: number): CanvasBox {
  const preferred = width ?? (purpose === 'portrait' ? 66 : purpose === 'qr' ? 72 : Math.min(200, 150 * ratio))
  const fallback = fitPhoto(area, ratio, {
    x: purpose === 'portfolio' ? area.left : area.right,
    y: purpose === 'portrait' ? area.top : area.bottom,
    width: preferred,
  })
  for (const scale of [1, 0.85, 0.7, 0.55]) {
    const box = fitPhoto(area, ratio, { ...fallback, width: Math.round(fallback.width * scale) })
    const free = findSpace(area, box, purpose)
    if (free) return free
  }
  return fallback
}
