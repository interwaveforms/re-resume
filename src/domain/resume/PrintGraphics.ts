/**
 * @file PrintGraphics
 * @description Paper artwork shared by the gallery, canvas and PDF. Paths are
 * bundled outlines in local units; a saved document can select a module and
 * treatment but cannot supply path data. Layout reserves the icon's advance
 * before wrapping a title. Page flourishes stay in the unprinted margins.
 */
import type { InfoModuleKind } from '../info/InfoModuleKind'
import type { GraphicStyle } from './AppearanceSettings'
import { decorationColor } from './Decoration'
import type { PageSetup } from './PageSetup'
import { pageHeight, pageWidth } from './PageSetup'
import type { TemplateDefinition } from './Template'

export type PrintSymbol = InfoModuleKind

const glyphs: Record<PrintSymbol, string> = {
  education: 'M3 12 L16 6 L29 12 L16 18 Z M8 15 V22 Q16 27 24 22 V15 M29 12 V20',
  internship: 'M5 10 H27 V26 H5 Z M11 10 V6 H21 V10 M5 15 Q16 21 27 15 M16 17 V20',
  project: 'M5 7 H13 L16 10 H27 V25 H5 Z M5 14 H27',
  skill: 'M10 9 L3 16 L10 23 M22 9 L29 16 L22 23 M19 6 L13 26',
  award: 'M16 4 C26 4 26 19 16 19 C6 19 6 4 16 4 Z M11 18 L8 28 L16 24 L24 28 L21 18 M14 11 L16 13 L19 10',
  jobIntent: 'M26 16 C26 30 5 30 5 16 C5 10 10 5 16 5 M21 16 C21 23 10 23 10 16 Q10 11 16 11 M16 16 L27 5 M22 10 V5 L27 2 V10 Z',
  selfEvaluation: 'M5 6 H27 V22 H15 L9 27 V22 H5 Z M10 12 H22 M10 17 H18',
  personal: 'M16 5 C24 5 24 17 16 17 C8 17 8 5 16 5 Z M5 27 C5 16 27 16 27 27',
  custom: 'M16 4 L29 11 L16 18 L3 11 Z M3 16 L16 23 L29 16 M3 21 L16 28 L29 21',
}

export interface PrintVector {
  readonly x: number
  readonly y: number
  readonly units: number
  readonly scale: number
  readonly path: string
  readonly stroke: string
  readonly weight: number
  readonly badge?: string
}

export const BADGE_PATH = 'M16 0 C37.3 0 37.3 32 16 32 C-5.3 32 -5.3 0 16 0 Z'

export function symbolAdvance(fontSize: number): number {
  return Math.ceil(fontSize * 1.8)
}

/** Place a single icon beside the first line; wrapped lines keep the same inset. */
export function headingVector(
  symbol: PrintSymbol, style: GraphicStyle, x: number, y: number,
  fontSize: number, lineHeight: number, color: string,
): PrintVector {
  const badge = style === 'badge'
  const size = Math.min(fontSize * 1.32, lineHeight)
  return {
    x: x + (symbolAdvance(fontSize) - size) / 2,
    y: y + (lineHeight - size) / 2,
    units: 32,
    scale: size / 32,
    path: glyphs[symbol],
    stroke: badge ? (color === '#ffffff' ? '#152943' : '#ffffff') : color,
    weight: badge ? 2.5 : 2.1,
    ...(badge && { badge: color }),
  }
}

/** All motifs have a 128 by 32 local bounding box, including stroke width. */
export function paperFlourish(
  page: PageSetup, template: TemplateDefinition, accent: string | null, graphics?: GraphicStyle,
): PrintVector[] {
  if (!graphics || graphics === 'clean') return []
  const art = template.tokens.paperArt
  const width = pageWidth(page)
  const bottom = pageHeight(page)
  const scale = Math.min(1, page.marginBottom / 42)
  const stroke = decorationColor(accent)
  const base = { units: 128, x: page.marginLeft, y: bottom - page.marginBottom + 4, scale, weight: 1.3, stroke }
  if (art === 'harbor') {
    return [{ ...base, x: 12, stroke: '#b7d9ed', path: [6, 12, 18, 24].map((y) =>
      `M2 ${y} c22 -15 40 15 62 0 s40 15 62 0`).join(' ') }]
  }
  if (art === 'willow') {
    return [{ ...base, x: 12, path: 'M4 27 Q64 27 121 4 M31 25 Q13 23 9 10 Q28 12 31 25 M58 21 Q39 18 36 4 Q53 6 58 21 M81 16 Q76 5 62 3 Q66 15 81 16 M46 24 Q56 35 73 24 M87 15 Q103 26 119 10 Q105 9 87 15' }]
  }
  if (art === 'masthead') {
    const size = Math.min(1.5, (page.marginTop - 4) / 32)
    if (size <= 0) return []
    return [{ ...base, scale: size, x: width - 128 * size - 6, y: 2, stroke: '#dfabbc',
      path: Array.from({ length: 10 }, (_, i) => `M${2 + i * 6} 30 Q64 ${2 + i * 2} ${126 - i * 6} 2`).join(' ') }]
  }
  if (art === 'folio') {
    const size = Math.min(1, page.marginTop / 52)
    return [{ ...base, x: (width - 128 * size) / 2, y: 1, scale: size,
      path: 'M23 12 H49 L57 5 L64 12 L71 5 L79 12 H105 M49 12 L57 19 L64 12 L71 19 L79 12' }]
  }
  return []
}
