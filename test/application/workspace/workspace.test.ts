/** @file workspace.test Cross-scope behavior over the same repositories as the workbench. */
import { describe, it, expect } from 'vitest'
import { WorkspaceSession, parseDirectory } from '../../../src/application/workspace/directory'
import { MemoryStudioStore } from '../../../src/infrastructure/workspace/StudioStore'
import {
  SequentialIdGenerator,
  FakeClock,
} from '../../../src/infrastructure/preview/deterministicEnvironment'
import { canShare, initialDirectory, spaceOf } from '../../../src/domain/workspace/Workspace'
import { scopeEntries } from '../../../src/application/workspace/scopeLibrary'
import { createPreviewConversationState } from '../../../src/bootstrap/previewConversation'
import { scopeChat, scopeResumes } from '../../../src/bootstrap/wiring/workspaceScope'
import { ReviewDesk, compareReview } from '../../../src/application/workspace/review'
import {
  asAgentRunId,
  asChangeRecordId,
  asJobPostingId,
} from '../../../src/domain/shared/branded-id'
import type { ChangeRecord } from '../../../src/domain/changes/ChangeRecord'
import { maskContact } from '../../../src/application/workspace/agentAccess'
import { evidence } from '../../../src/application/workspace/match'
import { createWorkspaceService } from '../../../src/bootstrap/wiring/workspace'
import { createMigratedDatabase } from '../../support/nodeSqliteDatabase'
import { SqliteStudioStore } from '../../../src/infrastructure/workspace/StudioStore'

function directory() {
  const data = initialDirectory()
  const first = data.spaces[0]!
  data.profiles.push({ id: 'other', name: 'Other', preferences: '' })
  data.spaces.push(
    { ...first, id: 'second', name: 'Local' },
    { ...first, id: 'third', profileId: 'other', name: 'External' },
  )
  return data
}

describe('profile and workspace permissions', () => {
  it('grants future facts by default, but never a private fact, an independent source or another identity', () => {
    const data = directory()
    const current = data.spaces[1]!
    expect(spaceOf('legacy')).toBe('home')
    expect(canShare(data, current, 'legacy', 'skill')).toBe(true)
    expect(canShare(data, current, 'ws_third_row', 'skill')).toBe(false)
    data.privateEntries.push('legacy')
    expect(canShare(data, current, 'legacy', 'skill')).toBe(false)
    current.sharing = 'selected'
    current.modules = ['project']
    current.future = false
    expect(canShare(data, current, 'ws_home_next', 'project')).toBe(false)
    current.future = true
    expect(canShare(data, current, 'ws_home_next', 'project')).toBe(true)
    data.spaces[0]!.sharing = 'independent'
    expect(canShare(data, current, 'ws_home_next', 'project')).toBe(false)
    expect(() => parseDirectory({ ...data, active: 'missing' })).toThrow()
  })
  it('survives reload with SQLite and rejects a stale directory update', async () => {
    const db = createMigratedDatabase()
    try {
      const store = new SqliteStudioStore(db)
      const ids = new SequentialIdGenerator('work')
      const first = await WorkspaceSession.load(store, ids)
      const second = await WorkspaceSession.load(store, ids)
      await first.change((d) => {
        d.spaces[0]!.name = 'AI 产品'
      })
      await expect(
        second.change((d) => {
          d.spaces[0]!.name = '旧值'
        }),
      ).rejects.toThrow()
      expect((await WorkspaceSession.load(store, ids)).space.name).toBe('AI 产品')
    } finally {
      db.close()
    }
  })
  it('separates resumes and chat even when the library is explicitly shared', async () => {
    const state = createPreviewConversationState()
    const session = new WorkspaceSession(new MemoryStudioStore(), state.ids, {
      ...directory(),
      active: 'second',
    })
    const original = (await state.resumes.listAll())[0]!
    expect(await scopeResumes(state.resumes, session).findById(original.id)).toBeNull()
    expect(await scopeChat(state, session).conversations.listAll()).toHaveLength(0)
    expect((await scopeEntries(state.entries, session).listAll()).length).toBeGreaterThan(0)
    await session.change((d) => {
      d.spaces[1]!.allowLibrary = false
    })
    expect(await scopeEntries(state.entries, session, true).listAll()).toHaveLength(0)
    expect(maskContact('邮箱 a@example.org 电话 13800000000')).toBe('邮箱 [邮箱] 电话 [手机]')
  })
  it('keeps shared library entries readable but immutable from another workspace', async () => {
    const state = createPreviewConversationState()
    const session = new WorkspaceSession(new MemoryStudioStore(), state.ids, {
      ...directory(),
      active: 'second',
    })
    const scoped = scopeEntries(state.entries, session)
    const shared = (await scoped.listAll())[0]
    if (!shared) throw new Error('Missing shared fixture entry.')
    const change: ChangeRecord = {
      id: asChangeRecordId('shared-entry-change'),
      scope: 'library',
      entity: 'infoEntry',
      entityId: shared.id,
      op: 'infoEntry.update',
      beforeJson: null,
      afterJson: null,
      origin: 'user',
      runId: null,
      conversationId: null,
      label: '修改共享资料',
      undoneAt: null,
      createdAt: state.clock.now(),
    }
    const mutation = /不能在当前空间操作其他空间的内容/u
    await expect(scoped.update({ ...shared, title: '不应写入的标题' }, change)).rejects.toThrow(mutation)
    await expect(scoped.delete(shared.id, change)).rejects.toThrow(mutation)
    await expect(
      scoped.reorder(shared.moduleKind, shared.customModuleId, [shared.id], change),
    ).rejects.toThrow(mutation)
    const unchanged = await state.entries.findById(shared.id)
    expect(unchanged?.title).toBe(shared.title)
    expect(unchanged?.sortOrder).toBe(shared.sortOrder)
  })
  it('keeps job input local, lists independent source statements and does not turn absent evidence into a score', async () => {
    const state = createPreviewConversationState()
    const session = new WorkspaceSession(new MemoryStudioStore(), state.ids)
    const app = createWorkspaceService(
      session,
      state.jobPostings,
      state.entries,
      state.resumes,
      state.clock,
    )
    const job = await app.saveJob('前端', 'TypeScript\n不存在的要求', '示例')
    expect((await app.listJobs())[0]?.id).toBe(job.id)
    await app.addSource('项目', '参与开发。参与开发。负责排版。')
    expect(session.snapshot().materials[0]?.facts.map((x) => x.status)).toEqual([
      'pending',
      'pending',
    ])
    const rows = evidence({ ...job, id: asJobPostingId('job') }, [], [])
    expect(rows.every((row) => !row.hits.length && !row.present.length)).toBe(true)
    expect(rows[0]).not.toHaveProperty('score')
  })
})

describe('review boundaries', () => {
  it('preserves user edits on a three-way conflict and does not write to a reference', async () => {
    const data = createPreviewConversationState()
    const session = new WorkspaceSession(new MemoryStudioStore(), data.ids)
    const repo = scopeResumes(data.resumes, session)
    const desk = new ReviewDesk(session, repo, new FakeClock())
    const draft = (await repo.listAll()).find((r) => r.status === 'draft')!
    const base = draft.document
    const change = { origin: 'agent' as const, runId: asAgentRunId('run'), label: '更改字号' }
    const suggested = { ...base, appearance: { ...base.appearance, fontScale: 1.1 } }
    const local = { ...base, appearance: { ...base.appearance, fontScale: 0.95 } }
    const mixed = compareReview(local, { base, draft: suggested, run: change.runId }, 1)
    expect(mixed.document.appearance).toEqual(local.appearance)
    expect(mixed.items[0]?.conflict).toBe(true)
    const reference = desk.forTurn(null, [draft.id], false)
    await expect(
      reference.saveDocument(draft.id, suggested, change, draft.currentRevision),
    ).rejects.toThrow()
    const writable = desk.forTurn(draft.id, [], true)
    await writable.saveDocument(draft.id, suggested, change, draft.currentRevision)
    expect((await repo.findById(draft.id))?.document).toEqual(base)
    const reloaded = new ReviewDesk(session, repo, data.clock)
    const view = await reloaded.inspect(draft)
    expect(view.document).toEqual(suggested)
    await reloaded.decide(draft, view.version, null, false)
    expect((await reloaded.inspect(draft)).items).toHaveLength(0)
  })
})
