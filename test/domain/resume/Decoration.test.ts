/**
 * @file Decoration.test
 * @description The appearance-to-decoration mapping both renderers share: the
 * accent resolves to its hex, the minimal template ignores the accent, and the
 * heading style passes through.
 */

import { describe, expect, it } from 'vitest'

import {
  DECORATION_INK,
  decorationColor,
  resolveDecoration,
} from '../../../src/domain/resume/Decoration'
import { listTemplates, resolveTemplate } from '../../../src/domain/resume/Template'
import { asTemplateId } from '../../../src/domain/shared/branded-id'
import { appearanceFor } from '../../../src/domain/resume/templates/tokens'
import { paperMarks, printInk } from '../../../src/domain/resume/PaperArt'
import { pageHeight, pageWidth } from '../../../src/domain/resume/PageSetup'

const APPEARANCE = appearanceFor('blue', 'accentBar', 12)

describe('resolveDecoration', () => {
  it('maps the accent colour to its hex and carries the heading style', () => {
    const decoration = resolveDecoration(APPEARANCE, resolveTemplate(asTemplateId('classicSingle')))

    expect(decoration).toEqual({ accent: '#2563eb', headingStyle: 'accentBar' })
  })

  it('leaves the accent unset for the template that ignores it', () => {
    const minimal = listTemplates().find((template) => template.id === 'minimal')
    expect(minimal).toBeDefined()
    if (minimal === undefined) return

    const decoration = resolveDecoration(APPEARANCE, minimal)

    expect(decoration.accent).toBeNull()
    expect(decoration.headingStyle).toBe('accentBar')
  })

  it('maps every accent token to a hex colour', () => {
    for (const accentColor of ['ink', 'blue', 'teal', 'green', 'amber', 'rose'] as const) {
      const decoration = resolveDecoration(
        { ...APPEARANCE, accentColor },
        resolveTemplate(asTemplateId('classicSingle')),
      )
      expect(decoration.accent).toMatch(/^#[0-9a-f]{6}$/u)
    }
  })
})

describe('paper artwork', () => {
  it('keeps every style inside both paper sizes and independent of UI theme', () => {
    const names = new Set<string>()
    for (const template of listTemplates()) {
      if (!template.tokens.paperArt) continue
      names.add(template.tokens.paperArt)
      for (const paper of ['A4', 'Letter'] as const) {
        const page = { ...template.defaults.pageSetup, paper }
        const decoration = resolveDecoration(template.defaults.appearance, template, page)
        const marks = paperMarks(page, template, decoration.accent, [
          { id: 'header', top: page.marginTop, x: page.marginLeft, width: 130, height: 42 },
          {
            id: 'section:one',
            top: 142,
            x: page.marginLeft,
            width: 130,
            height: 32,
            headingY: 163,
          },
        ])
        expect(marks.length).toBeGreaterThan(0)
        for (const mark of marks) {
          expect(Math.min(mark.x, mark.y)).toBeGreaterThanOrEqual(0)
          expect(mark.width + mark.x).toBeLessThanOrEqual(pageWidth(page) + 0.001)
          expect(mark.height + mark.y).toBeLessThanOrEqual(pageHeight(page) + 0.001)
        }
      }
    }
    expect(names.size).toBe(6)
  })

  it('uses inverse text only on dark paper regions, never on floating text', () => {
    const sidebar = resolveTemplate(asTemplateId('harbor'))
    expect(printInk(sidebar, null, 'entry:1', 1, false, 'ink')).toBe('#ffffff')
    expect(printInk(sidebar, null, 'entry:2', 2, false, 'ink')).toBe('ink')
    expect(printInk(sidebar, null, 'free:1', 1, true, 'ink')).toBe('ink')
  })
})

describe('decorationColor', () => {
  it('falls back to ink when the accent is absent', () => {
    expect(decorationColor(null)).toBe(DECORATION_INK)
    expect(decorationColor('#2563eb')).toBe('#2563eb')
  })
})
