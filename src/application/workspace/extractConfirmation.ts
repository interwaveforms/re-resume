/**
 * @file extractConfirmation
 * @description A reviewed extraction becomes an ordinary, reversible user entry.
 * Reuse an existing match without rewriting it. Source facts retain a literal
 * citation plus the entry id, not the model's summary or its raw response.
 */
import type { InfoEntry } from '../../domain/info/InfoEntry'
import { MODULE_FIELDS, validateFieldValues } from '../../domain/info/InfoFieldValue'
import { MODULE_DESCRIPTORS } from '../../domain/info/InfoModuleKind'
import { isDomainError } from '../../domain/shared/DomainError'
import type { CreateInfoEntryInput, CreateInfoEntryOutput } from '../info/createInfoEntry'
import type { WorkspaceSession } from './directory'
import type { ExtractedCandidate } from './extractSource'

interface Library {
  listEntries(): Promise<{ readonly entries: readonly InfoEntry[] }>
  createEntry(input: CreateInfoEntryInput): Promise<CreateInfoEntryOutput>
}

function normalize(value: unknown) {
  return typeof value === 'string'
    ? value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
    : ''
}

function reviewedFields(candidate: ExtractedCandidate) {
  try {
    return validateFieldValues(candidate.moduleKind, null, candidate.fields)
  } catch (error) {
    if (!isDomainError(error)) throw error
    const field = MODULE_FIELDS[candidate.moduleKind].find(
      (entry) => entry.key === error.detail?.id,
    )
    const label = field?.label ?? '必填字段'
    if (error.code === 'blankRequiredField') throw new Error(`请先补充${label}。`)
    if (error.code === 'endBeforeStart') throw new Error('结束日期不能早于开始日期。')
    throw new Error(`请检查${label}的格式和长度。`)
  }
}

function duplicate(
  entries: readonly InfoEntry[],
  candidate: ExtractedCandidate,
  fields: InfoEntry['fields'],
) {
  const kind = candidate.moduleKind
  const keys = [MODULE_DESCRIPTORS[kind].titleFieldKey]
  if (kind === 'internship') keys.push('role')
  if (kind === 'education') keys.push('degree')
  if (kind === 'internship' || kind === 'project' || kind === 'education') keys.push('startDate')
  if (kind === 'award') keys.push('date')
  const matching = entries.filter(
    (entry) =>
      entry.moduleKind === kind &&
      keys.every((key) => normalize(fields[key]) === normalize(entry.fields[key])),
  )
  const existing = matching.find((entry) =>
    Object.entries(fields).every(
      ([key, value]) => value === null || normalize(value) === normalize(entry.fields[key]),
    ),
  )
  if (!existing && matching.length)
    throw new Error('信息库中有同名经历且内容不同，请先核对已有条目，未重复写入。')
  return existing
}

export async function confirmExtraction(
  session: WorkspaceSession,
  library: Library,
  candidate: ExtractedCandidate,
  checked: boolean,
) {
  if (!checked) throw new Error('请先逐项核实待确认的内容。')
  const { sourceId, evidence, moduleKind } = candidate
  const fields = reviewedFields(candidate)
  const { entries } = await library.listEntries()
  const directory = session.snapshot()
  const source = directory.materials.find(
    (row) => row.id === sourceId && row.spaceId === session.id,
  )
  if (directory.active !== session.id || !evidence.trim() || !source?.body.includes(evidence)) {
    throw new Error('当前素材已改变，请重新提取。')
  }
  const existing = duplicate(entries, candidate, fields)
  const entry =
    existing ?? (await library.createEntry({ moduleKind, fields, origin: 'user' })).entry
  try {
    await session.change((copy) => {
      const material = copy.materials.find(
        (row) => row.id === sourceId && row.spaceId === session.id,
      )
      if (!material?.body.includes(evidence)) throw new Error('引用的原文已变化。')
      if (material.facts.some((fact) => fact.text === evidence && fact.entry === entry.id)) return
      const pending = material.facts.find((fact) => fact.text === evidence && !fact.entry)
      if (pending) {
        pending.entry = entry.id
        pending.status = 'confirmed'
      } else {
        material.facts.unshift({
          id: session.ids.next(),
          text: evidence,
          entry: entry.id,
          status: 'confirmed',
        })
      }
    })
  } catch {
    // The two repositories do not share a transaction. The retry reuses the saved row.
    throw new Error('条目已在信息库，但原文关联未保存。请重新核对，重复确认不会新增相同条目。')
  }
  return { entry, reused: !!existing }
}
