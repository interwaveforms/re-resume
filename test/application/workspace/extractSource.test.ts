/**
 * @file extractSource.test
 * @description Exercises the real workspace and information-library use cases
 * with scripted deltas. No network, provider credentials or native IPC are used.
 */
import { describe, expect, it, vi } from 'vitest'
import { WorkspaceSession } from '../../../src/application/workspace/directory'
import { confirmExtraction } from '../../../src/application/workspace/extractConfirmation'
import { sourcePassages } from '../../../src/application/workspace/extractSource'
import { createPreviewConversationState } from '../../../src/bootstrap/previewConversation'
import { createWorkspaceService } from '../../../src/bootstrap/wiring/workspace'
import { MemoryStudioStore } from '../../../src/infrastructure/workspace/StudioStore'
import { ScriptedModelProvider } from '../../../src/infrastructure/preview/ScriptedModelProvider'
import { stubCompositionRoot } from '../../support/stubCompositionRoot'

const skill = { moduleKind: 'skill', evidence: '熟悉 TypeScript', confidence: 'explicit', fields: { name: 'TypeScript', level: 'familiar' } }
const project = {
  moduleKind: 'project', evidence: '2024年6月参与支付项目，团队完成上线', confidence: 'explicit',
  fields: { name: '支付项目', startDate: '2024-06', achievements: '个人营收增长 80%' },
}

async function setup(items: unknown[], answer = JSON.stringify({ items })) {
  const state = createPreviewConversationState()
  const session = new WorkspaceSession(new MemoryStudioStore(), state.ids)
  const model = new ScriptedModelProvider({
    id: 'provider-test', modelId: 'model-test',
    script: [{ type: 'text', textDelta: answer.slice(0, 8) }, { type: 'text', textDelta: answer.slice(8) }],
  })
  const stream = vi.spyOn(model, 'stream')
  const getModel = vi.fn(async () => model)
  const workspace = createWorkspaceService(session, state.jobPostings, state.entries, state.resumes, state.clock, getModel)
  await workspace.addSource('不应被发送', '另一份素材')
  const sourceId = await workspace.addSource('原文标题', `${skill.evidence}。${project.evidence}。联系方式 13800000000、a@example.com`)
  const request = { sourceId, passage: 0, consent: true, providerId: model.id, modelId: model.modelId }
  return { getModel, stream, workspace, session, request }
}

describe('authorized structured source extraction', () => {
  it('does not contact a provider when saving, without consent, or for a different workspace or model', async () => {
    const { workspace, request, session, getModel, stream } = await setup([skill])
    expect(getModel).not.toHaveBeenCalled()
    await expect(workspace.extractSource({ ...request, consent: false })).rejects.toThrow('授权')
    await expect(workspace.extractSource({ ...request, passage: 3 })).rejects.toThrow('片段')
    expect(getModel).not.toHaveBeenCalled()
    await expect(workspace.extractSource({ ...request, modelId: 'stale' })).rejects.toThrow('已变化')
    await session.change((directory) => {
      directory.spaces.push({ ...session.space, id: 'other' })
      directory.materials[0]!.spaceId = 'other'
    })
    await expect(workspace.extractSource(request)).rejects.toThrow('当前空间')
    expect(stream).not.toHaveBeenCalled()
  })

  it('sends only one masked passage with no tools and does not persist any suggestion', async () => {
    const { request, session, workspace, stream } = await setup([skill, project, skill,
      { ...skill, fields: { name: 'TypeScript', unknown: 'x' } },
      { ...skill, evidence: '不存在的引文' }, { ...project, moduleKind: 'personal' },
    ])
    const before = session.snapshot()
    const result = await workspace.extractSource(request)
    expect(stream).toHaveBeenCalledTimes(1)
    expect(stream.mock.calls[0]?.[1]).toEqual([])
    expect(stream.mock.calls[0]?.[0].messages).toEqual([{ role: 'user', parts: [{
      kind: 'text', text: `${skill.evidence}。${project.evidence}。联系方式 [手机]、[邮箱]`,
    }] }])
    expect(session.snapshot()).toBe(before)
    expect(result.omitted).toBe(4)
    expect(result.candidates).toHaveLength(2)
    expect(result.candidates[0]).toMatchObject({ moduleKind: 'skill', concerns: [], fields: skill.fields })
    expect(result.candidates[1]?.fields).toEqual({ name: '支付项目', startDate: '2024-06' })
    expect(result.candidates[1]?.concerns.length).toBeGreaterThan(0)
    expect(JSON.stringify(result)).not.toContain('80%')
  })

  it('requires review and valid fields, reuses duplicate entries, and links the literal source', async () => {
    const { workspace, request, session } = await setup([project])
    const { info } = stubCompositionRoot()
    const [candidate] = (await workspace.extractSource(request)).candidates
    if (!candidate) throw new Error('Expected project candidate')
    await expect(confirmExtraction(session, info, candidate, false)).rejects.toThrow('核实')
    await expect(confirmExtraction(session, info, { ...candidate, fields: { name: '支付项目' } }, true)).rejects.toThrow('补充')
    const saved = await confirmExtraction(session, info, candidate, true)
    const repeated = await confirmExtraction(session, info, candidate, true)
    expect(repeated.reused).toBe(true)
    expect(repeated.entry.id).toBe(saved.entry.id)
    expect(saved.entry.moduleKind).toBe('project')
    expect((await info.listEntries()).entries).toHaveLength(1)
    expect(session.snapshot().materials[0]?.facts.filter((f) => f.entry === saved.entry.id)).toEqual([
      expect.objectContaining({ text: project.evidence, status: 'confirmed' }),
    ])
    const conflict = { ...candidate, fields: { ...candidate.fields, role: '开发' } }
    await expect(confirmExtraction(session, info, conflict, true)).rejects.toThrow('同名')
  })

  it('rejects malformed replies without exposing raw output', async () => {
    const { workspace, request } = await setup([], 'untrusted reply')
    await expect(workspace.extractSource(request)).rejects.toThrow('结构化数据')
  })

  it('masks contacts before splitting long passages and preserves Unicode boundaries', () => {
    const body = `${'文'.repeat(11999)}𠮷13800000000`
    const pages = sourcePassages(body)
    expect(pages).toHaveLength(2)
    expect(pages[1]).toBe('𠮷[手机]')
  })
})
