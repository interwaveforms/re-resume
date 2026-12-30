/**
 * @file conversationStore.test
 * @description The stored side of the conversation against the real use cases:
 * list loading and restore, one send with its authoritative reload, cancel with
 * the partial answer kept, retry after a failure, the list operations, and the
 * per-write undo.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ChangeRecord } from '../../../../src/domain/changes/ChangeRecord'
import {
  asChangeRecordId,
  asMessageId,
  asResumeId,
  asRevisionId,
} from '../../../../src/domain/shared/branded-id'
import { ModelCallError } from '../../../../src/infrastructure/http/ProviderAdapters/errors'
import { createInfoService } from '../../../../src/bootstrap/wiring/info'
import { createConversationService } from '../../../../src/bootstrap/wiring/conversation'
import { ActiveRunRegistry } from '../../../../src/application/generation/activeRunRegistry'
import { ResumeEntryReferences } from '../../../../src/infrastructure/persistence/resume/ResumeEntryReferences'
import {
  InMemoryChangeLogRepository,
  InMemoryCustomModuleRepository,
  InMemoryEntryReferenceQuery,
  InMemoryInfoEntryRepository,
} from '../../../../src/infrastructure/preview/inMemoryInfoRepositories'
import { InMemoryLastOpenedConversationStore } from '../../../../src/infrastructure/preview/inMemoryRepositories'
import { DEFAULT_APP_SETTINGS } from '../../../../src/domain/settings/AppSettings'
import { useConversationStore } from '../../../../src/presentation/features/conversation/stores/conversationStore'
import { useWorkspacePanel } from '../../../../src/presentation/features/workspace/workspacePanel'
import type { ConversationServices } from '../../../../src/presentation/features/conversation/stores/conversationStore'
import { useRunStore } from '../../../../src/presentation/features/conversation/stores/runStore'
import { useSettingsStore } from '../../../../src/presentation/app/stores/settingsStore'
import { createConversationBed } from '../../../support/conversationBed'
import type { ConversationBed } from '../../../support/conversationBed'
import { FixedBytesPdfExporter, RecordingPdfFileSaver } from '../../../support/pdfDoubles'
import { FixedClock, SequentialIdGenerator } from '../../../support/fakeEnvironment'
import { MESSAGE_WINDOW } from '../../../../src/presentation/features/conversation/stores/conversationStore'

interface Harness {
  readonly bed: ConversationBed
  readonly services: ConversationServices
  readonly lastOpened: InMemoryLastOpenedConversationStore
  readonly undo: ReturnType<typeof vi.fn>
  readonly undoRevision: ReturnType<typeof vi.fn>
}

function createHarness(): Harness {
  const bed = createConversationBed()
  const conversation = createConversationService({
    repositories: {
      conversations: bed.conversations,
      messages: bed.messages,
      messageContexts: bed.messageContexts,
      attachments: bed.attachments,
      jobPostings: bed.jobPostings,
      runs: bed.runs,
      invocations: bed.invocations,
      fileStore: bed.fileStore,
    },
    library: {
      entries: bed.entries,
      customModules: bed.customModules,
      references: new ResumeEntryReferences(bed.resumes),
      resumes: bed.resumes,
      changes: bed.changes,
      measurer: bed.measurer,
    },
    clock: bed.clock,
    ids: bed.ids,
    model: bed.model,
    titleModel: null,
    activeRuns: new ActiveRunRegistry(),
    secrets: [],
    pdfExporter: new FixedBytesPdfExporter(),
    pdfSaver: new RecordingPdfFileSaver(),
  })
  const infoClock = new FixedClock()
  const infoIds = new SequentialIdGenerator('info')
  const changes = new InMemoryChangeLogRepository()
  const entries = new InMemoryInfoEntryRepository(changes)
  const customModules = new InMemoryCustomModuleRepository(entries, changes)
  const info = createInfoService({
    entries,
    customModules,
    references: new InMemoryEntryReferenceQuery(),
    clock: infoClock,
    ids: infoIds,
  })
  const lastOpened = new InMemoryLastOpenedConversationStore()
  const undo = vi.fn(async (input: { changeId: string }) => ({ id: input.changeId }) as unknown as ChangeRecord)
  const undoRevision = vi.fn(async () => ({ label: '修改' }))
  return {
    bed,
    lastOpened,
    undo,
    undoRevision,
    services: {
      conversation,
      info,
      lastOpened,
      libraryChanges: { undo, undoRevision, readChange: async () => null },
    },
  }
}

async function flush(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

async function connect(harness: Harness): Promise<void> {
  useConversationStore.getState().connect(harness.services)
  await flush()
}



beforeEach(() => {
  useRunStore.getState().reset()
  useConversationStore.getState().connect(null)
  useSettingsStore.setState({ settings: DEFAULT_APP_SETTINGS, status: 'ready', error: null })
})

afterEach(() => {
  useConversationStore.getState().connect(null)
})

describe('conversationStore loading', () => {
  it('restores the most recent stored session on connect', async () => {
    const harness = createHarness()
    const first = await harness.services.conversation.createConversation({ title: '更早的会话' })
    await new Promise((resolve) => {
      setTimeout(resolve, 5)
    })
    const second = await harness.services.conversation.createConversation({ title: '最新的会话' })
    await harness.services.conversation.appendMessage({
      conversationId: second.id,
      kind: 'user',
      markdown: '你好',
    })
    await connect(harness)
    await flush()

    const state = useConversationStore.getState()
    expect(state.listStatus).toBe('ready')
    expect(state.conversations.map((entry) => entry.title)).toEqual(['最新的会话', '更早的会话'])
    expect(state.activeId).toBe(second.id)
    expect(state.messages.map((message) => message.markdown)).toEqual(['你好'])
    expect(first.id).not.toBe(second.id)
  })

  it('restores the session recorded as last opened instead of the newest', async () => {
    const harness = createHarness()
    const older = await harness.services.conversation.createConversation({ title: '更早的会话' })
    await new Promise((resolve) => {
      setTimeout(resolve, 5)
    })
    const newer = await harness.services.conversation.createConversation({ title: '最新的会话' })
    harness.lastOpened.write(older.id)

    await connect(harness)
    await flush()

    expect(useConversationStore.getState().activeId).toBe(older.id)
    expect(useConversationStore.getState().activeId).not.toBe(newer.id)
  })

  it('records the opened session and restores it on the next connect', async () => {
    const harness = createHarness()
    const older = await harness.services.conversation.createConversation({ title: '更早的会话' })
    await new Promise((resolve) => {
      setTimeout(resolve, 5)
    })
    const newer = await harness.services.conversation.createConversation({ title: '最新的会话' })
    await connect(harness)
    await flush()

    // The first connect had no preference and opened the newest session.
    expect(useConversationStore.getState().activeId).toBe(newer.id)
    expect(harness.lastOpened.read()).toBe(newer.id)

    await useConversationStore.getState().openConversation(older.id)
    expect(harness.lastOpened.read()).toBe(older.id)

    // A new launch: the store is disconnected and the same services connect
    // again, so the restore reads what the previous session recorded.
    useConversationStore.getState().connect(null)
    await connect(harness)
    await flush()
    expect(useConversationStore.getState().activeId).toBe(older.id)
  })

  it('keeps the draft when nothing is stored', async () => {
    const harness = createHarness()
    await connect(harness)
    await flush()

    expect(useConversationStore.getState().activeId).toBeNull()
    expect(useConversationStore.getState().draft).toBe(true)
  })

  it('keeps the session created while the first listing was in flight', async () => {
    const harness = createHarness()
    const conversation = harness.services.conversation
    const readList = conversation.listConversations.bind(conversation)
    let releaseListing!: () => void
    const listingGate = new Promise<void>((resolve) => {
      releaseListing = resolve
    })
    // The first listing reads its answer before the send creates a row and
    // lands after it: the stale answer the race hands back.
    vi.spyOn(conversation, 'listConversations').mockImplementationOnce(async () => {
      const listed = await readList()
      await listingGate
      return listed
    })

    let releaseTurn!: () => void
    const turnGate = new Promise<void>((resolve) => {
      releaseTurn = resolve
    })
    harness.bed.model.enqueue({
      chunks: [{ type: 'text', textDelta: '收到。' }],
      beforeEachChunk: () => turnGate,
    })

    await connect(harness)
    expect(useConversationStore.getState().listStatus).toBe('loading')

    useConversationStore.getState().setComposerText('先发这一条')
    const sending = useConversationStore.getState().send()
    for (let index = 0; index < 50 && !useRunStore.getState().started; index += 1) {
      await flush()
    }
    expect(useRunStore.getState().started).toBe(true)
    const createdId = useConversationStore.getState().activeId
    expect(createdId).not.toBeNull()

    releaseListing()
    await flush()

    const during = useConversationStore.getState()
    expect(during.activeId).toBe(createdId)
    expect(during.draft).toBe(false)
    expect(useRunStore.getState().status).toBe('running')
    expect(during.messages.some((message) => message.kind === 'user')).toBe(true)

    releaseTurn()
    await sending
    await flush()

    const settled = useConversationStore.getState()
    expect(settled.activeId).toBe(createdId)
    expect(settled.messages.at(-1)?.markdown).toBe('收到。')
  })

  it('clears a selection missing from a listing read after it was made', async () => {
    const harness = createHarness()
    const created = await harness.services.conversation.createConversation({ title: '会被删除的会话' })
    await connect(harness)
    await flush()

    expect(useConversationStore.getState().activeId).toBe(created.id)

    // Another window removed the row. The read runs after the selection existed,
    // so the absent row is the deletion it reports.
    await harness.bed.conversations.delete(created.id)
    await useConversationStore.getState().loadConversations()

    expect(useConversationStore.getState().activeId).toBeNull()
    expect(useConversationStore.getState().draft).toBe(true)
  })
})

describe('conversationStore send flow', () => {
  it('creates the session, sends the turn and shows the stored answer', async () => {
    const harness = createHarness()
    harness.bed.model.enqueue({ chunks: [{ type: 'text', textDelta: '我先看一下岗位。' }] })
    await connect(harness)
    await flush()

    useConversationStore.getState().setComposerText('帮我准备简历')
    await useConversationStore.getState().send()
    await flush()

    const state = useConversationStore.getState()
    expect(state.activeId).not.toBeNull()
    expect(state.draft).toBe(false)
    expect(state.messages.map((message) => message.kind)).toEqual(['user', 'assistant'])
    expect(state.messages[0]?.markdown).toBe('帮我准备简历')
    expect(state.messages[1]?.markdown).toBe('我先看一下岗位。')
    expect(state.messages[1]?.status).toBe('complete')
    expect(state.composer.text).toBe('')
    // The first turn renamed the default session from its text.
    expect(state.conversations[0]?.title).toBe('帮我准备简历')
  })

  it('sends the context chips with the user turn', async () => {
    const harness = createHarness()
    harness.bed.model.enqueue({ chunks: [{ type: 'text', textDelta: '收到。' }] })
    await connect(harness)
    await flush()

    useConversationStore
      .getState()
      .addContext({ kind: 'entry', refId: 'entry-1' as never }, '项目经历：订单中台')
    useConversationStore.getState().setComposerText('看看这条')
    await useConversationStore.getState().send()
    await flush()

    const user = useConversationStore.getState().messages[0]
    expect(user?.kind).toBe('user')
    const contexts = useConversationStore.getState().contextsByMessage[user?.id ?? '']
    expect(contexts).toEqual([{ kind: 'entry', refId: 'entry-1' }])
    expect(useConversationStore.getState().composer.contexts).toEqual([])
  })

  it('keeps attached resumes read-only unless selected as the edit target', async () => {
    const harness = createHarness()
    harness.bed.model.enqueue({ chunks: [{ type: 'text', textDelta: '收到。' }] })
    await connect(harness)
    await flush()

    useConversationStore
      .getState()
      .addContext({ kind: 'resume', refId: asResumeId('resume-1') }, '简历：前端实习简历')
    useConversationStore.getState().setComposerText('按这份简历调整')
    await useConversationStore.getState().send()
    await flush()

    const rows = (
      harness.bed.runs as unknown as { readonly rows: ReadonlyMap<string, { resumeId: string | null }> }
    ).rows
    const runs = [...rows.values()]
    expect(runs).toHaveLength(1)
    expect(runs[0]?.resumeId).toBeNull()
    const user = useConversationStore.getState().messages[0]
    expect(useConversationStore.getState().contextsByMessage[user?.id ?? '']).toEqual([
      { kind: 'resume', refId: 'resume-1' },
    ])
  })

  it('preserves the explicit edit target while a different resume is attached', async () => {
    const harness = createHarness()
    harness.bed.model.enqueue({ chunks: [{ type: 'text', textDelta: '收到。' }] })
    await connect(harness)
    await flush()
    const chat = useConversationStore.getState()
    useWorkspacePanel.getState().choose(chat.activeId ?? 'new', { resume: asResumeId('resume-a') })
    try {
      await chat.sendMessage('对照乙修改甲', [{ kind: 'resume', refId: asResumeId('resume-b') }])
      const rows = (harness.bed.runs as unknown as { rows: ReadonlyMap<string, { resumeId: string | null }> }).rows
      expect([...rows.values()].map((run) => run.resumeId)).toEqual(['resume-a'])
    } finally {
      useWorkspacePanel.setState({ focuses: {} })
    }
  })

  it('keeps the partial answer and records the cancellation', async () => {
    const harness = createHarness()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    harness.bed.model.enqueue({
      chunks: [
        { type: 'text', textDelta: '第一段' },
        { type: 'text', textDelta: '第二段' },
      ],
      beforeEachChunk: () => gate,
    })
    await connect(harness)
    await flush()

    useConversationStore.getState().setComposerText('写一段')
    const sending = useConversationStore.getState().send()
    for (let index = 0; index < 50 && !useRunStore.getState().started; index += 1) {
      await flush()
    }
    expect(useRunStore.getState().started).toBe(true)

    await useConversationStore.getState().cancel()
    release()
    await sending
    await flush()

    const assistant = useConversationStore.getState().messages.at(-1)
    expect(assistant?.status).toBe('cancelled')
    expect(assistant?.markdown).toBe('第一段')
    expect(assistant?.errorText).toBe('已取消')
  })

  it('retries a failed answer and replaces it with the new one', async () => {
    const harness = createHarness()
    harness.bed.model.enqueue({
      error: new ModelCallError('服务拒绝', { retryable: false, status: 400 }),
    })
    harness.bed.model.enqueue({ chunks: [{ type: 'text', textDelta: '这次成功' }] })
    await connect(harness)
    await flush()

    useConversationStore.getState().setComposerText('再试一次')
    await useConversationStore.getState().send()
    await flush()
    const failed = useConversationStore.getState().messages.at(-1)
    expect(failed?.status).toBe('failed')
    expect(useConversationStore.getState().error?.message).toContain('服务拒绝')

    await useConversationStore.getState().retry(asMessageId(failed?.id ?? ''))
    await flush()

    const messages = useConversationStore.getState().messages
    expect(messages.map((message) => message.kind)).toEqual(['user', 'assistant'])
    expect(messages.at(-1)?.status).toBe('complete')
    expect(messages.at(-1)?.markdown).toBe('这次成功')
  })
})

describe('conversationStore list operations', () => {
  it('renames, pins and deletes a stored session', async () => {
    const harness = createHarness()
    const created = await harness.services.conversation.createConversation({ title: '原会话' })
    await connect(harness)
    await flush()

    const renamed = await useConversationStore.getState().renameConversation(created.id, '新标题')
    expect(renamed).toBe(true)
    expect(useConversationStore.getState().conversations[0]?.title).toBe('新标题')

    const pinned = await useConversationStore.getState().togglePinned(created.id, true)
    expect(pinned).toBe(true)
    expect(useConversationStore.getState().conversations[0]?.pinned).toBe(true)

    const removed = await useConversationStore.getState().removeConversation(created.id)
    expect(removed).toBe(true)
    expect(useConversationStore.getState().conversations).toEqual([])
    expect(useConversationStore.getState().activeId).toBeNull()
  })

  it('reports a refused rename without dropping the row', async () => {
    const harness = createHarness()
    const created = await harness.services.conversation.createConversation({ title: '原会话' })
    await connect(harness)
    await flush()

    const renamed = await useConversationStore
      .getState()
      .renameConversation(created.id, ' '.repeat(3))

    expect(renamed).toBe(false)
    expect(useConversationStore.getState().conversations[0]?.title).toBe('原会话')
    expect(useConversationStore.getState().error?.message).toBe('必填项不能为空。')
  })
})

describe('conversationStore undo', () => {
  it('calls the library undo once and marks the change undone', async () => {
    const harness = createHarness()
    await connect(harness)
    await flush()

    const done = await useConversationStore
      .getState()
      .undoChange(asChangeRecordId('change-1'))

    expect(done).toBe(true)
    expect(harness.undo).toHaveBeenCalledWith({ changeId: 'change-1' })
    expect(useConversationStore.getState().undone.has('change-1')).toBe(true)
    await expect(
      useConversationStore.getState().undoChange(asChangeRecordId('change-1')),
    ).resolves.toBe(false)
  })

  it('reports the reason the undo was refused', async () => {
    const harness = createHarness()
    harness.undo.mockRejectedValueOnce(new Error('这条变更已经撤销过了。'))
    await connect(harness)
    await flush()

    const done = await useConversationStore
      .getState()
      .undoChange(asChangeRecordId('change-1'))

    expect(done).toBe(false)
    expect(useConversationStore.getState().error?.message).toContain('已经撤销')
    expect(useConversationStore.getState().undone.has('change-1')).toBe(false)
  })

  it('reverses a resume revision through the revision capability', async () => {
    const harness = createHarness()
    await connect(harness)
    await flush()

    const done = await useConversationStore
      .getState()
      .undoRevision(asResumeId('resume-1'), asRevisionId('revision-1'))

    expect(done).toBe(true)
    expect(harness.undoRevision).toHaveBeenCalledWith({
      resumeId: 'resume-1',
      revisionId: 'revision-1',
    })
    expect(useConversationStore.getState().undone.has('revision-1')).toBe(true)
    await expect(
      useConversationStore
        .getState()
        .undoRevision(asResumeId('resume-1'), asRevisionId('revision-1')),
    ).resolves.toBe(false)
  })

  it('reports a refused revision undo and keeps the button available', async () => {
    const harness = createHarness()
    harness.undoRevision.mockRejectedValueOnce(new Error('已不是当前版本。'))
    await connect(harness)
    await flush()

    const done = await useConversationStore
      .getState()
      .undoRevision(asResumeId('resume-1'), asRevisionId('revision-1'))

    expect(done).toBe(false)
    expect(useConversationStore.getState().error?.message).toContain('当前版本')
    expect(useConversationStore.getState().undone.has('revision-1')).toBe(false)
    expect(useConversationStore.getState().undoBusy.has('revision-1')).toBe(false)
  })
})


describe('conversationStore attachments', () => {
  function imageFile(name: string, marker: number, type = 'image/png'): File {
    const bytes = new Uint8Array(64)
    bytes[0] = marker
    return new File([bytes], name, { type })
  }

  it('ingests an attached image and sends it as an image part', async () => {
    const harness = createHarness()
    harness.bed.model.supportsImages = true
    await connect(harness)
    await flush()

    await useConversationStore.getState().attachFiles([imageFile('职位截图.png', 1)])
    const attached = useConversationStore.getState().composer.attachments
    expect(attached).toHaveLength(1)
    expect(useConversationStore.getState().attachmentIngesting).toBe(0)
    expect(useConversationStore.getState().attachmentError).toBeNull()

    useConversationStore.getState().setComposerText('帮我针对这个岗位做简历')
    await useConversationStore.getState().send()
    await flush()
    await flush()

    const userParts = harness.bed.model.requests[0]?.messages[0]?.parts ?? []
    expect(userParts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'text', text: '帮我针对这个岗位做简历' }),
        expect.objectContaining({ kind: 'image', mimeType: 'image/png' }),
      ]),
    )
    const imagePart = userParts.find((part) => part.kind === 'image')
    expect(imagePart?.kind === 'image' ? imagePart.base64.length : 0).toBeGreaterThan(0)

    const conversationId = useConversationStore.getState().activeId
    expect(conversationId).not.toBeNull()
    const stored = await harness.services.conversation.listMessages(
      conversationId as never,
      MESSAGE_WINDOW,
    )
    const user = stored.find((message) => message.kind === 'user')
    expect(user?.attachmentIds).toEqual([attached[0]?.attachment.id])
    expect(useConversationStore.getState().composer.attachments).toEqual([])
  })

  it('reuses one row for the same image bytes', async () => {
    const harness = createHarness()
    await connect(harness)
    await flush()

    await useConversationStore
      .getState()
      .attachFiles([imageFile('a.png', 2), imageFile('b.png', 2)])

    const attachments = useConversationStore.getState().composer.attachments
    expect(attachments).toHaveLength(1)
    expect(useConversationStore.getState().attachmentError).toBeNull()
  })

  it('refuses a file that is not an image and keeps the valid ones', async () => {
    const harness = createHarness()
    await connect(harness)
    await flush()

    await useConversationStore
      .getState()
      .attachFiles([
        imageFile('ok.png', 3),
        new File([new Uint8Array([1, 2, 3])], '说明.txt', { type: 'text/plain' }),
      ])

    expect(useConversationStore.getState().composer.attachments).toHaveLength(1)
    expect(useConversationStore.getState().attachmentError?.message).toContain('不是支持的图片格式')
  })

  it('refuses more than four images and names the ceiling', async () => {
    const harness = createHarness()
    await connect(harness)
    await flush()

    await useConversationStore
      .getState()
      .attachFiles([
        imageFile('1.png', 11),
        imageFile('2.png', 12),
        imageFile('3.png', 13),
        imageFile('4.png', 14),
        imageFile('5.png', 15),
      ])

    expect(useConversationStore.getState().composer.attachments).toHaveLength(4)
    expect(useConversationStore.getState().attachmentError?.message).toContain('最多携带 4 个附件')
  })

  it('refuses a single image above the per-file ceiling', async () => {
    const harness = createHarness()
    await connect(harness)
    await flush()

    const oversized = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'huge.png', {
      type: 'image/png',
    })
    await useConversationStore.getState().attachFiles([oversized])

    expect(useConversationStore.getState().composer.attachments).toEqual([])
    expect(useConversationStore.getState().attachmentError?.message).toContain('单个附件不能超过')
  })

  it('loads the rows a transcript names into the cache', async () => {
    const harness = createHarness()
    await connect(harness)
    await flush()

    const attachment = await harness.services.conversation.ingestAttachment({
      kind: 'image',
      mimeType: 'image/png',
      bytes: new Uint8Array([9, 8, 7]),
    })
    await useConversationStore.getState().ensureAttachments([attachment.id])

    expect(useConversationStore.getState().attachmentsById[attachment.id]).toMatchObject({
      id: attachment.id,
      mimeType: 'image/png',
    })
    expect(useConversationStore.getState().attachmentLoad[attachment.id]).toBe('ready')
  })

  it('sends a one-off screenshot message without touching the composer', async () => {
    const harness = createHarness()
    harness.bed.model.supportsImages = true
    await connect(harness)
    await flush()

    const sent = await useConversationStore
      .getState()
      .sendWithFiles('帮我针对这个岗位做简历', [imageFile('jd.png', 4)])

    expect(sent).toBe(true)
    expect(useConversationStore.getState().composer.attachments).toEqual([])
    const conversationId = useConversationStore.getState().activeId
    const stored = await harness.services.conversation.listMessages(
      conversationId as never,
      MESSAGE_WINDOW,
    )
    const user = stored.find((message) => message.kind === 'user')
    expect(user?.markdown).toBe('帮我针对这个岗位做简历')
    expect(user?.attachmentIds).toHaveLength(1)
  })

  it('reports the image refusal the run loop records for a text-only model', async () => {
    const harness = createHarness()
    harness.bed.model.supportsImages = false
    await connect(harness)
    await flush()

    await useConversationStore.getState().attachFiles([imageFile('shot.png', 5)])
    useConversationStore.getState().setComposerText('看这张图')
    await useConversationStore.getState().send()
    await flush()
    await flush()

    const conversationId = useConversationStore.getState().activeId
    const stored = await harness.services.conversation.listMessages(
      conversationId as never,
      MESSAGE_WINDOW,
    )
    const assistant = stored.find((message) => message.kind === 'assistant')
    expect(assistant?.status).toBe('failed')
    expect(assistant?.errorText).toContain('不支持图片')
    expect(useConversationStore.getState().messages.some((message) => message.kind === 'assistant')).toBe(true)
  })
})
