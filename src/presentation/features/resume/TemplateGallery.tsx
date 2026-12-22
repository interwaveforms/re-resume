/**
 * @file TemplateGallery
 * @description Paper miniatures use synthetic type and the actual print paths.
 * Selecting a filter or previewing colours never writes a revision or reads
 * personal details. Only the active card uses document-specific graphics.
 */
import { useState } from 'react'
import type { TemplateDefinition } from '../../../domain/resume/Template'
import { contentWidth, pageWidth, pageHeight } from '../../../domain/resume/PageSetup'
import { paperMarks, printInk } from '../../../domain/resume/PaperArt'
import { DECORATION_INK } from '../../../domain/resume/Decoration'
import type { GraphicStyle } from '../../../domain/resume/AppearanceSettings'
import { BADGE_PATH, headingVector, paperFlourish, symbolAdvance } from '../../../domain/resume/PrintGraphics'
import type { PrintVector } from '../../../domain/resume/PrintGraphics'
import { useResumeStore, templateChoices } from './resumeStore'
import { accentHex } from './resumeFormat'
import { Icon } from '../../app/components/Icon'

const chapters = [
  ['internship', '工作经历'], ['project', '项目经验'], ['education', '教育背景'],
  ['award', '荣誉奖项'], ['skill', '专业技能'], ['jobIntent', '求职方向'], ['custom', '其他经历'],
] as const

function MiniatureVector({ vector }: { readonly vector: PrintVector }) {
  const { x, y, scale, weight, badge, path, stroke } = vector
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      {badge && <path d={BADGE_PATH} fill={badge} />}
      <path d={path} stroke={stroke} strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </g>
  )
}

function TemplateSchematic({ template, accent, graphics = 'clean' }: Pick<TemplateCardProps, 'template' | 'accent' | 'graphics'>) {
  const { tokens, defaults } = template
  const page = defaults.pageSetup
  const width = pageWidth(page)
  const height = pageHeight(page)
  const main = contentWidth(page)
  const split = page.columns === 2
  const first = split ? Math.round(main * tokens.columnRatio) : main
  const centered = tokens.headerLayout === 'centered'
  const header = { id: 'header', x: page.marginLeft, top: page.marginTop, width: first, height: tokens.name.fontSize * 2.2 + 42 }
  const columns = [{ left: page.marginLeft, width: first, start: header.top + header.height + 29 }]
  if (split) columns.push({ left: page.marginLeft + first + tokens.columnGutter, width: main - first - tokens.columnGutter, start: page.marginTop })
  const sections = columns.flatMap((col, index) => {
    const side = split && index === 0
    const spacing = side ? 142 : 133 + tokens.sectionSpacing * 2
    return Array.from({ length: side ? 3 : 5 }, (_, i) => ({
      id: `section:${index}-${i}`, x: col.left, top: col.start + spacing * i, width: col.width,
      height: spacing, headingY: col.start + spacing * i + 13, column: index + 1,
      chapter: chapters[side ? i + 4 : i] ?? chapters[0], side,
    })).filter((item) => item.top + 112 <= height - page.marginBottom)
  })
  const ink = template.id === 'minimal' ? DECORATION_INK : accent
  const marks = paperMarks(page, template, ink, [header, ...sections])
  const headerInk = printInk(template, ink, 'header', 1, false, DECORATION_INK)
  const origin = header.x + (centered ? first / 2 : 0)
  const hasPortrait = !centered && !split && graphics !== 'clean'
  return (
    <div className="template-schematic" aria-hidden="true">
      <svg className="template-paper" viewBox={`0 0 ${width} ${height}`} focusable="false">
        {marks.map(({ fill, ...rect }, i) => <rect key={i} {...rect} fill={fill} />)}
        {paperFlourish(page, template, ink, graphics).map((vector, i) => <MiniatureVector key={`art-${i}`} vector={vector} />)}
        <g fill={headerInk} textAnchor={centered ? 'middle' : 'start'}>
          <text x={origin} y={header.top + 34} fontSize={tokens.name.fontSize * 1.65} fontWeight={700}>林 澈</text>
          <text x={origin} y={header.top + 58} fontSize={split ? 14 : 16} letterSpacing={1.5}>DESIGNER</text>
          <rect x={origin - (centered ? 105 : 0)} y={header.top + 69} width={split ? first * 0.82 : 210} height={5} rx={2} opacity={0.58} />
        </g>
        {hasPortrait && (
          <g transform={`translate(${header.x + first - 42} ${header.top + 40})`} fill={headerInk}>
            <circle r={36} opacity={0.17} />
            <circle r={12} cy={-8} />
            <path d="M-23 24 C-22 0 22 0 23 24 Q0 45 -23 24" />
          </g>
        )}
        {sections.map(({ id, x, top, width: w, column, chapter, side }, index) => {
          const color = printInk(template, ink, id, column, false, DECORATION_INK)
          const rule = color === '#ffffff' ? color : ink
          const style = defaults.appearance.headingStyle
          const size = side ? 17 : 20
          const inset = graphics === 'clean' ? 0 : symbolAdvance(size)
          return (
            <g key={id} transform={`translate(${x} ${top})`}>
              {style === 'boxed' && <rect x={-4} y={-4} width={w + 8} height={34} strokeWidth={2} stroke={rule} fill="none" />}
              {style === 'accentBar' && <rect x={-9} width={5} height={24} fill={rule} />}
              {style === 'underline' && <rect y={30} width={w} height={2} fill={rule} />}
              {graphics !== 'clean' && <MiniatureVector vector={headingVector(chapter[0], graphics, 0, 0, size, 26, rule)} />}
              <text x={inset} y={20} fill={color} fontSize={size} fontWeight={700}>{chapter[1]}</text>
              <rect y={47} width={w * 0.55} height={9} rx={2} fill={color} opacity={0.81} />
              {!side && <rect x={w * 0.81} y={48} width={w * 0.19} height={6} rx={2} fill={color} opacity={0.5} />}
              {[0.97, 0.84, index % 2 ? 0.48 : 0.72].map((fraction, i) => (
                <rect key={i} y={70 + i * 17} width={w * fraction} rx={2} height={6} fill={color} opacity={0.42} />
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
  readonly graphics?: GraphicStyle
  readonly disabled?: boolean
  readonly onSelect: (template: TemplateDefinition) => void
}

export function TemplateCard({ template, selected, accent, disabled = false, graphics, onSelect }: TemplateCardProps) {
  const columns = template.defaults.pageSetup.columns === 2 ? '双栏' : '单栏'
  return (
    <button
      type="button" role="radio" aria-checked={selected}
      aria-label={`${template.name} · ${columns}`}
      className={selected ? 'template-card template-card-selected' : 'template-card'}
      title={template.description} disabled={disabled}
      onClick={() => { if (!selected) onSelect(template) }}
    >
      <TemplateSchematic template={template} accent={accent} graphics={graphics ?? template.defaults.appearance.graphics} />
      {selected && <span className="template-picked"><Icon name="check" size={12} /></span>}
      <span className="template-card-copy">
        <span className="template-card-title">{template.name}</span>
        <span className="template-columns">{columns}</span>
      </span>
    </button>
  )
}

const groups = [['all', '全部'], ['one', '单栏'], ['two', '双栏'], ['studio', '新增']] as const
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
            <button type="button" key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
          ))}
        </div>
        <label>
          <input type="checkbox" disabled={frozen || committing || pending} checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          保留当前配色
        </label>
      </div>
      <p className="studio-hint" role="status">
        {selected ? `当前：${selected.name} · ${selected.description}` : '选择模板，只改变外观。'}
        {frozen ? ' 定稿后需复制为草稿再切换。' : ' 图片需自行添加。'}
      </p>
      <div className="template-grid" role="radiogroup" aria-label="简历模板">
        {filtered.map((choice) => (
          <TemplateCard
            key={choice.template.id} {...choice}
            graphics={choice.selected ? resume?.document.appearance.graphics ?? 'clean' : undefined}
            accent={accentHex(choice.selected || keep ? activeColor : choice.template.defaults.appearance.accentColor)}
            disabled={frozen || committing || pending}
            onSelect={(template) => { void setTemplate(template.id, !keep) }}
          />
        ))}
      </div>
    </div>
  )
}
