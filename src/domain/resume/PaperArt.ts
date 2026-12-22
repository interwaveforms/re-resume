/**
 * @file PaperArt
 * @description A shared vector underlay for paper, PDF and gallery thumbnails.
 * Rectangles are in paper points (including margins); they never enter the text
 * flow or intercept selection. The caller supplies already measured anchors.
 */
import type { TemplateDefinition } from './Template'
import type { PageSetup } from './PageSetup'
import { contentWidth, pageHeight, pageWidth } from './PageSetup'
import { decorationColor, DECORATION_INK } from './Decoration'

export interface PaperAnchor {
  readonly id: string
  readonly x: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly headingY?: number
  readonly freeText?: boolean
}
export interface PaperMark {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly fill: string
}

const paper = '#ffffff'

/** Mix solid print colours rather than relying on renderer-specific alpha handling. */
function blend(color: string, base: string, weight: number): string {
  const channels = [1, 3, 5].map((start) => {
    const a = Number.parseInt(color.slice(start, start + 2), 16)
    const b = Number.parseInt(base.slice(start, start + 2), 16)
    return Math.round(a * weight + b * (1 - weight))
      .toString(16)
      .padStart(2, '0')
  })
  return `#${channels.join('')}`
}

export function paperMarks(
  page: PageSetup,
  template: TemplateDefinition,
  accent: string | null,
  anchors: readonly PaperAnchor[],
): PaperMark[] {
  const { paperArt: art, columnRatio, columnGutter, ruleAfterHeader } = template.tokens
  const width = pageWidth(page)
  const height = pageHeight(page)
  const color = decorationColor(accent)
  const dark = blend(color, '#101827', 0.54)
  const soft = blend(color, paper, 0.09)
  const split = page.marginLeft + Math.round(contentWidth(page) * columnRatio) + columnGutter / 2
  const header = anchors.find((item) => item.id === 'header')
  const marks: PaperMark[] = []
  function paint(x: number, y: number, w: number, h: number, fill: string) {
    if (w <= 0 || h <= 0 || y >= height || x >= width) return
    marks.push({ x, y, width: Math.min(w, width - x), height: Math.min(h, height - y), fill })
  }
  if (art === 'harbor') {
    paint(0, 0, split, height, dark)
    paint(split, 0, width - split, 6, color)
  } else if (art === 'willow') {
    paint(0, 0, split, height, soft)
    paint(split - 1, 0, 1, height, blend(color, paper, 0.38))
    paint(page.marginLeft, page.marginTop - 14, 32, 3, color)
  } else if (art === 'ledger') {
    paint(page.marginLeft, page.marginTop - 12, contentWidth(page), 3, color)
    paint(
      split,
      page.marginTop,
      0.8,
      height - page.marginTop - page.marginBottom,
      blend(color, paper, 0.3),
    )
  } else if (art === 'masthead') {
    paint(0, 0, width, header ? header.top + header.height + 5 : 6, dark)
  } else if (art === 'timeline') {
    const rail = page.marginLeft - 15
    const headings = anchors.filter((item) => item.headingY !== undefined)
    const start = headings[0]?.headingY
    const end = headings[headings.length - 1]?.headingY
    if (start !== undefined && end !== undefined)
      paint(rail - 0.5, start, 1, end - start, blend(color, paper, 0.38))
    for (const heading of headings) paint(rail - 3, (heading.headingY ?? 0) - 3, 6, 6, color)
  } else if (art === 'folio') {
    const inset = Math.min(
      21,
      page.marginTop / 2,
      page.marginLeft / 2,
      page.marginBottom / 2,
      page.marginRight / 2,
    )
    for (const x of [inset, width - inset - 0.75]) paint(x, inset, 0.75, height - inset * 2, color)
    for (const y of [inset, height - inset - 0.75]) paint(inset, y, width - inset * 2, 0.75, color)
    paint(width / 2 - 19, inset - 1, 38, 3, color)
  }
  if (ruleAfterHeader && header)
    paint(header.x, header.top + header.height, header.width, 1, art ? color : DECORATION_INK)
  // User-positioned text is not confined to a flow column. Keep its ink legible
  // even when a person drags it across a dark background boundary.
  if (art === 'harbor' || art === 'masthead') {
    for (const item of anchors) {
      if (
        item.freeText &&
        (art === 'harbor'
          ? item.x < split
          : item.top < (header ? header.top + header.height + 5 : 6))
      ) {
        paint(item.x, item.top, item.width, item.height, paper)
      }
    }
  }
  return marks
}

export function printInk(
  template: TemplateDefinition,
  accent: string | null,
  id: string,
  column: number,
  absolute: boolean,
  fallback: string,
): string {
  const art = template.tokens.paperArt
  if (absolute || !art) return fallback
  if ((art === 'harbor' && column === 1) || (art === 'masthead' && id === 'header')) return paper
  if (id.startsWith('section:') || id === 'header')
    return blend(decorationColor(accent), DECORATION_INK, 0.8)
  return fallback
}
