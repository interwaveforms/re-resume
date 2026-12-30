/** @file turnAccess.test Exercise the registry and review boundary with no external model requests. */
import { expect, it } from 'vitest'
import { createToolBed, createToolConversation, toolContextOf } from '../../support/toolBed'
import { WorkspaceSession } from '../../../src/application/workspace/directory'
import { MemoryStudioStore } from '../../../src/infrastructure/workspace/StudioStore'
import { ReviewDesk } from '../../../src/application/workspace/review'
import { turnAccess } from '../../../src/application/workspace/agentAccess'
import { policyFor } from '../../../src/application/workspace/turnPolicy'
import { scopeResumes } from '../../../src/bootstrap/wiring/workspaceScope'
import { asMessageId } from '../../../src/domain/shared/branded-id'
import type { RunAgentTurnInput } from '../../../src/application/generation/runAgentTurn'

async function setup() {
  const bed = createToolBed()
  const session = new WorkspaceSession(new MemoryStudioStore(), bed.ids)
  const repo = scopeResumes(bed.resumes, session)
  const desk = new ReviewDesk(session, repo, bed.clock)
  const chat = await createToolConversation(bed)
  const draft = (await repo.listAll()).find((row) => row.status === 'draft')!
  const request: RunAgentTurnInput = {
    conversationId: chat.id,
    userMessage: { kind: 'user', conversationId: chat.id, markdown: '优化简历' },
    activeResumeId: draft.id,
    model: null,
    editMode: 'review',
  }
  return { bed, session, repo, desk, chat, draft, request }
}

it('persists the original permission on retry and suppresses writes in analysis mode', async () => {
  const { bed, session, desk, request } = await setup()
  const id = asMessageId('message-1')
  await policyFor(session).rememberTurn(id, { ...request, editMode: 'read' })
  const retry = await policyFor(session).retryPolicy(id)
  const { registry } = turnAccess(bed.deps, session, desk, { ...request, ...retry })
  expect(registry.list().every((tool) => tool.risk === 'read')).toBe(true)
  expect(registry.get('createResume')).toBeUndefined()
  expect(registry.schemas().some((schema) => schema.name === 'writeResumeSummary')).toBe(false)
})

it('stages an actual draft tool call, previews without saving, then commits one accepted revision', async () => {
  const { bed, session, repo, desk, chat, draft, request } = await setup()
  const { registry } = turnAccess(bed.deps, session, desk, request)
  const tool = registry.get('writeResumeSummary')!
  const result = await tool.execute(
    { resumeId: draft.id, text: '新的简介' },
    toolContextOf(bed, chat),
  )
  expect(result).toMatchObject({ revisionId: expect.stringMatching(/^pending:/u) })
  expect((await repo.findById(draft.id))?.currentRevision).toBe(draft.currentRevision)
  const view = await desk.inspect(draft)
  expect(view.items).toMatchObject([{ key: 'summary', after: '新的简介', conflict: false }])
  await desk.decide(draft, view.version, 'summary', true)
  const after = (await repo.findById(draft.id))!
  expect(after.currentRevision).not.toBe(draft.currentRevision)
  expect(after.document.overrides.find((entry) => entry.target.kind === 'summary')?.text).toBe(
    '新的简介',
  )
  expect((await desk.inspect(after)).items).toEqual([])
})
