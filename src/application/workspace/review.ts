/**
 * @file review
 * @description Store the agent's candidate independently from the accepted document.
 * Review uses a three-way comparison; conflicting manual edits cannot be overwritten
 * by a bulk operation. Related page, template and section decisions stay together.
 */
import type { ResumeDocumentState } from '../../domain/resume/DocumentState'
import { validateResumeDocument } from '../../domain/resume/DocumentState'
import type { ResumeRepository } from '../../domain/resume/ports/ResumeRepository'
import type { Resume } from '../../domain/resume/Resume'
import { assertMutable } from '../../domain/resume/Resume'
import { sectionDisplayName } from '../../domain/resume/ResumeSection'
import type { ResumeOverride } from '../../domain/resume/ResumeOverride'
import { overrideTargetKey } from '../../domain/resume/ResumeOverride'
import type { ResumeId, AgentRunId } from '../../domain/shared/branded-id'
import { asAgentRunId, asRevisionId } from '../../domain/shared/branded-id'
import type { Clock } from '../../domain/shared/Clock'
import type { WorkspaceSession } from './directory'

type Doc = ResumeDocumentState
interface Proposal {
  base: Doc
  draft: Doc
  run: AgentRunId
}
export interface ReviewItem {
  key: string
  label: string
  before: string
  after: string
  conflict: boolean
}
export interface ReviewView {
  items: ReviewItem[]
  document: Doc
  version: number
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
function parts(doc: Doc) {
  return new Map<string, unknown>([
    [
      'layout',
      { templateId: doc.templateId, pageSetup: doc.pageSetup, appearance: doc.appearance },
    ],
    ['sections', doc.sections],
    ['canvas', doc.canvas],
    ...doc.overrides.map((row): [string, unknown] => [overrideTargetKey(row.target), row]),
  ])
}
function apply(doc: Doc, source: Doc, key: string): Doc {
  if (key === 'layout')
    return {
      ...doc,
      templateId: source.templateId,
      pageSetup: source.pageSetup,
      appearance: source.appearance,
    }
  if (key === 'sections') return { ...doc, sections: source.sections }
  if (key === 'canvas') return { ...doc, canvas: source.canvas }
  const replacement = source.overrides.filter((row) => overrideTargetKey(row.target) === key)
  return {
    ...doc,
    overrides: [
      ...doc.overrides.filter((row) => overrideTargetKey(row.target) !== key),
      ...replacement,
    ],
  }
}
function describe(doc: Doc, key: string): string {
  if (key === 'layout')
    return `${doc.templateId} · 字号 ${Math.round(doc.appearance.fontScale * 100)}% · ${doc.pageSetup.columns} 栏 · 行高 ${doc.appearance.lineHeight}`
  if (key === 'sections')
    return (
      doc.sections
        .filter((s) => s.visible && s.entryIds.length)
        .map((s) => {
          const titles = s.entrySnapshots?.map((entry) => entry.title).join('、')
          return `${sectionDisplayName(s, s.moduleSnapshot ?? null)}：${titles || `${s.entryIds.length} 项`}`
        })
        .join(' / ') || '未选择经历'
    )
  if (key === 'canvas')
    return doc.canvas.freeBlocks.map((block) => block.text ?? block.kind).join(' / ') || '无自由块'
  const row: ResumeOverride | undefined = doc.overrides.find(
    (o) => overrideTargetKey(o.target) === key,
  )
  return row?.text ?? '使用原始内容'
}
const labels: Record<string, string> = {
  layout: '模板与排版',
  sections: '章节与选材',
  canvas: '画布内容',
  summary: '个人简介',
}
export function compareReview(current: Doc, proposal: Proposal, version: number): ReviewView {
  const base = parts(proposal.base)
  const next = parts(proposal.draft)
  const manual = parts(current)
  const items: ReviewItem[] = []
  let document = current
  for (const key of new Set([...base.keys(), ...next.keys()])) {
    if (same(next.get(key), base.get(key)) || same(next.get(key), manual.get(key))) continue
    const conflict = !same(base.get(key), manual.get(key))
    items.push({
      key,
      label: labels[key] ?? '经历文案',
      conflict,
      before: describe(current, key),
      after: describe(proposal.draft, key),
    })
    if (!conflict) document = apply(document, proposal.draft, key)
  }
  return { items, document, version }
}

export class ReviewDesk {
  private readonly listeners = new Set<() => void>()
  private tick = 0
  private queue: Promise<unknown> = Promise.resolve()
  constructor(
    private readonly session: WorkspaceSession,
    private readonly repo: ResumeRepository,
    private readonly clock: Clock,
  ) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  snapshot = () => this.tick
  private serialize<T>(fn: () => Promise<T>) {
    const result = this.queue.then(fn, fn)
    this.queue = result
    return result
  }
  private async load(id: ResumeId) {
    const row = await this.session.store.read(`review:${this.session.require(id)}`)
    const parsed = row ? (JSON.parse(row.body) as Partial<Proposal>) : null
    if (!parsed?.base || !parsed.draft || !parsed.run)
      return { version: row?.version ?? 0, proposal: null }
    validateResumeDocument(parsed.base)
    validateResumeDocument(parsed.draft)
    return {
      version: row!.version,
      proposal: { base: parsed.base, draft: parsed.draft, run: asAgentRunId(parsed.run) },
    }
  }
  private async save(id: ResumeId, version: number, proposal: Proposal | null) {
    await this.session.store.save(
      `review:${this.session.require(id)}`,
      version,
      JSON.stringify(proposal ?? {}),
    )
    this.tick += 1
    this.listeners.forEach((notify) => notify())
  }
  async inspect(resume: Resume): Promise<ReviewView> {
    const { version, proposal } = await this.load(resume.id)
    return proposal
      ? compareReview(resume.document, proposal, version)
      : { version, items: [], document: resume.document }
  }
  async decide(resume: Resume, version: number, key: string | null, accept: boolean) {
    await this.serialize(async () => {
      const row = await this.load(resume.id)
      const now = await this.repo.findById(resume.id)
      if (
        !now ||
        !row.proposal ||
        version !== row.version ||
        now.currentRevision !== resume.currentRevision
      )
        throw new Error('简历或建议已变更，请重新审阅。')
      assertMutable(now)
      const p = row.proposal
      const { items } = compareReview(now.document, p, version)
      const selection = items.filter((item) => (key === null ? !item.conflict : key === item.key))
      if (!selection.length) throw new Error('请逐项决定如何保留手动编辑。')
      let document = now.document
      for (const item of selection) {
        if (accept) document = apply(document, p.draft, item.key)
        p.draft = apply(p.draft, p.base, item.key)
      }
      if (accept) {
        validateResumeDocument(document)
        await this.repo.saveDocument(
          now.id,
          document,
          { label: '接受助手建议', origin: 'agent', runId: p.run },
          now.currentRevision,
        )
      }
      await this.save(now.id, version, selection.length === items.length ? null : p)
    })
  }
  /** A new draft is directly editable. Existing references are read-only except the explicit target. */
  forTurn(
    target: ResumeId | null,
    references: readonly string[],
    review: boolean,
  ): ResumeRepository {
    const repo = this.repo
    const created = new Set<string>()
    const readable = (id: string) => id === target || created.has(id) || references.includes(id)
    const pendingVersions = new Map<string, number>()
    const writable = (id: string) => {
      if (id !== target && !created.has(id))
        throw new Error('请选择当前编辑目标。参考简历只可阅读。')
    }
    return {
      ...repo,
      listAll: async () => (await repo.listAll()).filter((item) => readable(item.id)),
      findById: async (id) => {
        if (!readable(id)) return null
        const row = await repo.findById(id)
        if (!row || !review || id !== target) return row
        const view = await this.inspect(row)
        pendingVersions.set(id, view.version)
        return { ...row, document: view.document }
      },
      insertWithInitialRevision: async (row, rev) => {
        await repo.insertWithInitialRevision(row, rev)
        created.add(row.id)
      },
      updateMetadata: (id, patch, time) => {
        writable(id)
        if (review && id === target) throw new Error('请在简历中直接修改标题或目标岗位。')
        return repo.updateMetadata(id, patch, time)
      },
      moveCursor: (id, revision) => {
        writable(id)
        return repo.moveCursor(id, revision)
      },
      saveDocument: (id, state, change, expected) =>
        this.serialize(async () => {
          writable(id)
          if (!review || id !== target) return repo.saveDocument(id, state, change, expected)
          const current = await repo.findById(id)
          if (!current || !change.runId || current.currentRevision !== expected)
            throw new Error('文档已变更，请重新生成建议。')
          assertMutable(current)
          validateResumeDocument(state)
          const { version, proposal } = await this.load(id)
          if (pendingVersions.has(id) && pendingVersions.get(id) !== version) {
            throw new Error('另一项操作已更新建议，请重新检查当前草稿。')
          }
          // Rebase unrelated manual edits before another proposal is layered on top.
          let base = current.document
          if (proposal) {
            for (const item of compareReview(current.document, proposal, version).items) {
              base = apply(base, proposal.base, item.key)
            }
          }
          if (
            proposal &&
            compareReview(current.document, proposal, version).items.some((item) => item.conflict)
          )
            throw new Error('请先处理手动修改冲突。')
          const draft = { base, draft: state, run: change.runId }
          await this.save(id, version, draft)
          pendingVersions.set(id, version + 1)
          return {
            ...change,
            id: asRevisionId(`pending:${current.id}:${version + 1}`),
            resumeId: id,
            seq: 0,
            state,
            supersededAt: null,
            createdAt: this.clock.now(),
          }
        }),
    }
  }
}
