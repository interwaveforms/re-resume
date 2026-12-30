/**
 * @file match
 * @description Deterministic evidence lookup for offline JD review. Counts literal
 * signals, not suitability: an absence is unknown and never a hiring prediction.
 */
import type { InfoEntry } from '../../domain/info/InfoEntry'
import type { JobPosting } from '../../domain/generation/JobPosting'
import type { LayoutBlock } from '../../domain/resume/Layout'
import type { SectionSelection } from '../resume/sectionSelection'

function tokens(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z][a-z0-9+#.-]*|[\u3400-\u9fff]{2,}/gu) ?? []
  const units = words.flatMap((word) => {
    if (/^[a-z]/u.test(word)) return [word.replace(/[.-]+$/u, '')]
    const pairs: string[] = []
    for (let i = 1; i < word.length; i++) pairs.push(word.slice(i - 1, i + 1))
    return pairs
  })
  return [
    ...new Set(
      units.filter(
        (word) =>
          ![
            '岗位',
            '职责',
            '要求',
            '经验',
            '熟悉',
            '具备',
            '以上',
            '相关',
            '负责',
            '优先',
            '掌握',
            '能力',
            '良好',
            '工作',
            '参与',
            '精通',
            '了解',
            '以及',
            '技术',
            '开发',
            '我们',
            '有以',
            '使用',
            'and',
            'or',
            'the',
            'in',
            'to',
            'with',
          ].includes(word),
      ),
    ),
  ]
}
export function evidence(
  job: JobPosting,
  entries: readonly InfoEntry[],
  blocks: readonly LayoutBlock[],
) {
  const requirements = job.parsed?.requirements.length
    ? job.parsed.requirements
    : job.rawText.split(/[\n；;。]+/u).filter((line) => !/^公司：/u.test(line))
  const library = entries.map((entry) => ({
    entry,
    terms: new Set(tokens([entry.title, ...Object.values(entry.fields)].join(' '))),
  }))
  const printed = new Set(
    tokens(blocks.flatMap((block) => block.paragraphs.map((p) => p.text)).join(' ')),
  )
  return [...new Set(requirements.map((line) => line.trim()).filter(Boolean))]
    .slice(0, 80)
    .map((line) => {
      const keywords = tokens(line)
      const hits = library
        .map(({ entry, terms }) => ({ entry, matches: keywords.filter((term) => terms.has(term)) }))
        .filter((hit) => hit.matches.length > 0)
        .sort((a, b) => b.matches.length - a.matches.length)
      return { line, hits, present: keywords.filter((term) => printed.has(term)) }
    })
}
export function suggestSelection(
  job: JobPosting,
  entries: readonly InfoEntry[],
): SectionSelection[] {
  const weights = new Map<string, number>()
  for (const { hits } of evidence(job, entries, [])) {
    for (const { entry, matches } of hits)
      weights.set(entry.id, (weights.get(entry.id) ?? 0) + matches.length)
  }
  const groups = new Map<string, SectionSelection>()
  for (const entry of [...entries].sort(
    (a, b) => (weights.get(b.id) ?? 0) - (weights.get(a.id) ?? 0),
  )) {
    const { moduleKind, customModuleId } = entry
    if (!weights.has(entry.id) && !['personal', 'education'].includes(moduleKind)) continue
    const key = customModuleId ?? moduleKind
    const old = groups.get(key)?.entryIds ?? []
    const max = ['personal', 'jobIntent'].includes(moduleKind) ? 1 : moduleKind === 'skill' ? 8 : 3
    if (old.length < max)
      groups.set(key, { moduleKind, customModuleId, entryIds: [...old, entry.id] })
  }
  return [...groups.values()]
}
