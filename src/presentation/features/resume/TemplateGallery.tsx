/**
 * @file TemplateGallery
 * @description Lightweight paper miniatures share the print underlay with the canvas and PDF.
 * Filtering is local to the chooser and never writes a document revision.
 */
import { useState } from 'react'
import type { TemplateDefinition } from '../../../domain/resume/Template'
import { contentWidth, pageWidth, pageHeight } from '../../../domain/resume/PageSetup'
import { paperMarks, printInk } from '../../../domain/resume/PaperArt'
import { DECORATION_INK } from '../../../domain/resume/Decoration'
import { useResumeStore, templateChoices } from './resumeStore'
import { accentHex } from './resumeFormat'
import { Icon } from '../../app/components/Icon'

/** A synthetic page avoids reading personal information to render a picker. */
function TemplateSchematic({
  template,
  accent,
}: {
  readonly template: TemplateDefinition
  readonly accent: string
}) {
  const { tokens, defaults } = template
  const page = defaults.pageSetup
  const width = pageWidth(page)
  const height = pageHeight(page)
  const main = contentWidth(page)
  const split = page.columns === 2
  const first = split ? Math.round(main * tokens.columnRatio) : main
  const centered = tokens.headerLayout === 'centered'
  const header = {
    id: 'header',
    x: page.marginLeft,
    top: page.marginTop,
    width: first,
    height: tokens.name.fontSize * 2.2 + 28,
  }
  const columns = [{ left: page.marginLeft, width: first, start: header.top + header.height + 30 }]
  if (split)
    columns.push({
      left: page.marginLeft + first + tokens.columnGutter,
      width: main - first - tokens.columnGutter,
      start: page.marginTop,
    })
  const sections = columns.flatMap((col, index) => {
    const spacing = index === 0 && split ? 145 : 140 + tokens.sectionSpacing * 2
    return Array.from({ length: 5 }, (_, i) => ({
      id: `section:${index}-${i}`,
      x: col.left,
      top: col.start + spacing * i,
      width: col.width,
      height: spacing,
      headingY: col.start + spacing * i + 7,
      column: index + 1,
    })).filter((item) => item.top + 85 <= height - page.marginBottom)
  })
  const ink = template.id === 'minimal' ? DECORATION_INK : accent
  const marks = paperMarks(page, template, ink, [header, ...sections])
  const headerInk = printInk(template, ink, 'header', 1, false, DECORATION_INK)
  const titleWidth = Math.min(tokens.name.fontSize * 6, first * 0.8)
  const contactWidth = first * (split ? 0.95 : 0.55)
  const align = (w: number) => header.x + (centered ? (first - w) / 2 : 0)
  return (
    <div className="template-schematic" aria-hidden="true">
      <svg className="template-paper" viewBox={`0 0 ${width} ${height}`} focusable="false">
        {marks.map(({ fill, ...rect }, i) => (
          <rect key={i} {...rect} fill={fill} />
        ))}
        <rect
          x={align(titleWidth)}
          y={header.top}
          width={titleWidth}
          height={tokens.name.fontSize * 1.15}
          rx={3}
          fill={headerInk}
        />
        <rect
          x={align(contactWidth)}
          y={header.top + tokens.name.fontSize * 1.7}
          width={contactWidth}
          height={7}
          fill={headerInk}
          opacity={0.58}
        />
        {sections.map(({ id, x, top, width: w, column }) => {
          const color = printInk(template, ink, id, column, false, DECORATION_INK)
          const lineColor = color === '#ffffff' ? color : ink
          const style = defaults.appearance.headingStyle
          return (
            <g key={id} transform={`translate(${x},${top})`}>
              {style === 'boxed' && (
                <rect
                  x={-4}
                  y={-5}
                  width={w + 8}
                  height={24}
                  strokeWidth={3}
                  stroke={lineColor}
                  fill="none"
                />
              )}
              {style === 'accentBar' && <rect x={-10} width={5} height={16} fill={lineColor} />}
              {style === 'underline' && <rect y={20} width={w} height={2.5} fill={lineColor} />}
              <rect
                width={Math.min(86, w * 0.52)}
                height={tokens.sectionHeader.fontSize}
                fill={color}
              />
              <rect y={34} width={w * 0.67} height={9} fill={color} opacity={0.76} />
              {[0.98, 0.85, 0.93, 0.62].map((size, i) => (
                <rect
                  key={i}
                  y={55 + i * 16}
                  width={w * size}
                  height={6.5}
                  fill={color}
                  opacity={0.38}
                />
              ))}
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export interface TemplateCardProps {
  readonly template: TemplateDefinition
  readonly selected: boolean
  readonly accent: string
  readonly disabled?: boolean
  readonly onSelect: (template: TemplateDefinition) => void
}

export function TemplateCard({
  template,
  selected,
  accent,
  disabled = false,
  onSelect,
}: TemplateCardProps) {
  const columns = template.defaults.pageSetup.columns === 2 ? '双栏' : '单栏'
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={`${template.name} · ${columns}`}
      className={selected ? 'template-card template-card-selected' : 'template-card'}
      title={template.description}
      disabled={disabled}
      onClick={() => {
        if (!selected) onSelect(template)
      }}
    >
      <TemplateSchematic template={template} accent={accent} />
      {selected && (
        <span className="template-picked">
          <Icon name="check" size={12} />
        </span>
      )}
      <span className="template-card-copy">
        <span className="template-card-title">{template.name}</span>
        <span className="template-columns">{columns}</span>
      </span>
    </button>
  )
}

const groups = [
  ['all', '全部'],
  ['one', '单栏'],
  ['two', '双栏'],
  ['studio', '新增'],
] as const
export function TemplateGallery({ pending = false }: { readonly pending?: boolean }) {
  const resume = useResumeStore((state) => state.resume)
  const committing = useResumeStore((state) => state.committing)
  const setTemplate = useResumeStore((state) => state.setTemplate)
  const [filter, setFilter] = useState<(typeof groups)[number][0]>('all')
  const [keep, setKeep] = useState(false)
  const choices = templateChoices(resume)
  const selected = choices.find((choice) => choice.selected)?.template
  const filtered = choices.filter(({ template }) => {
    if (filter === 'studio') return Boolean(template.tokens.paperArt)
    if (filter === 'all') return true
    return template.defaults.pageSetup.columns === (filter === 'two' ? 2 : 1)
  })
  const frozen = resume?.status === 'frozen'
  const activeColor = resume?.document.appearance.accentColor ?? 'ink'
  return (
    <div className="studio-stack">
      <div className="template-filter">
        <div role="group" aria-label="筛选简历模板">
          {groups.map(([id, label]) => (
            <button
              type="button"
              key={id}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <label>
          <input
            type="checkbox"
            disabled={frozen || committing || pending}
            checked={keep}
            onChange={(e) => setKeep(e.target.checked)}
          />
          保留当前配色
        </label>
      </div>
      <div className="template-grid" role="radiogroup" aria-label="简历模板">
        {filtered.map((choice) => (
          <TemplateCard
            key={choice.template.id}
            {...choice}
            accent={accentHex(
              choice.selected || keep
                ? activeColor
                : choice.template.defaults.appearance.accentColor,
            )}
            disabled={frozen || committing || pending}
            onSelect={(template) => {
              void setTemplate(template.id, !keep)
            }}
          />
        ))}
      </div>
      <p className="studio-hint" role="status">
        {selected ? `当前：${selected.name} · ${selected.description}` : '选择模板，只改变外观。'}
        {frozen ? ' 定稿后需复制为草稿再切换。' : ''}
      </p>
    </div>
  )
}
