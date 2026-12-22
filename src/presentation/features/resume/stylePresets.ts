/**
 * @file stylePresets
 * @description Stores a versioned collection of named styles per workspace.
 * Only the template, appearance and page rules cross this boundary. A stale
 * view cannot replace a newer collection or write into a different workspace.
 */

import { z } from 'zod'
import { ACCENT_COLORS, FONT_PAIRS, GRAPHIC_STYLES, HEADING_STYLES, assertAppearance } from '../../../domain/resume/AppearanceSettings'
import type { ResumeDocumentState } from '../../../domain/resume/DocumentState'
import { PAPER_SIZES, validatePageSetup } from '../../../domain/resume/PageSetup'
import { getTemplate } from '../../../domain/resume/Template'
import { asTemplateId } from '../../../domain/shared/branded-id'
import type { StudioStore } from '../../../domain/workspace/Workspace'

export const PRESET_NAME_LIMIT = 40
const nameSchema = z.string().trim().min(1).max(PRESET_NAME_LIMIT).regex(/^[^\p{Cc}]+$/u)
const styleSchema = z.strictObject({
  name: nameSchema,
  templateId: z.string().transform(asTemplateId),
  appearance: z.strictObject({
    accentColor: z.enum(ACCENT_COLORS),
    fontPairId: z.enum(FONT_PAIRS),
    fontScale: z.number(),
    lineHeight: z.number(),
    sectionSpacing: z.number(),
    headingStyle: z.enum(HEADING_STYLES),
    graphics: z.enum(GRAPHIC_STYLES).optional(),
  }),
  pageSetup: z.strictObject({
    paper: z.enum(PAPER_SIZES),
    marginTop: z.number(),
    marginRight: z.number(),
    marginBottom: z.number(),
    marginLeft: z.number(),
    columns: z.union([z.literal(1), z.literal(2)]),
    showPageNumber: z.boolean(),
  }),
})
const collectionSchema = z.strictObject({ format: z.literal(1), items: z.array(styleSchema).max(100) })
export type StylePreset = z.infer<typeof styleSchema>
interface Scope {
  readonly id: string
  readonly store: StudioStore
}
export interface PresetCollection {
  readonly space: string
  readonly version: number
  readonly items: readonly StylePreset[]
}

function parse(raw: unknown): StylePreset[] {
  const { items } = collectionSchema.parse(raw)
  const names = new Set<string>()
  for (const item of items) {
    const template = getTemplate(item.templateId)
    if (!template || names.has(item.name)) throw new Error('样式预设中的模板或名称无效。')
    names.add(item.name)
    assertAppearance(item.appearance)
    validatePageSetup(item.pageSetup, template)
  }
  return items
}

export async function loadStylePresets(scope: Scope): Promise<PresetCollection> {
  const row = await scope.store.read(`styles:${scope.id}`)
  return {
    space: scope.id,
    version: row?.version ?? 0,
    items: row === null ? [] : parse(JSON.parse(row.body)),
  }
}

export async function saveStylePresets(
  scope: Scope,
  current: PresetCollection,
  items: readonly StylePreset[],
): Promise<PresetCollection> {
  if (scope.id !== current.space) throw new Error('工作空间已切换，请重新打开外观面板。')
  const checked = parse({ format: 1, items })
  await scope.store.save(`styles:${scope.id}`, current.version, JSON.stringify({ format: 1, items: checked }))
  return { space: scope.id, version: current.version + 1, items: checked }
}

export function createStylePreset(
  collection: PresetCollection,
  input: string,
  source: Pick<ResumeDocumentState, 'templateId' | 'appearance' | 'pageSetup'>,
): StylePreset {
  const result = nameSchema.safeParse(input)
  if (!result.success) throw new Error(`请输入 1 至 ${PRESET_NAME_LIMIT} 个字符的预设名称。`)
  const name = result.data
  if (collection.items.some((item) => item.name === name)) throw new Error('预设名称已存在，请换一个名称。')
  if (collection.items.length >= 100) throw new Error('当前空间最多保存 100 个样式预设，请先移除不用的预设。')
  const { templateId, appearance, pageSetup } = source
  return styleSchema.parse({ name, templateId, appearance, pageSetup })
}
