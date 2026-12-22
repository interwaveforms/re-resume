/**
 * @file conversationStore
 * @description The conversation list, the open transcript and the composer of
 * the assistant. One store owns the stored side of the conversation; the live
 * stream buffer lives in `runStore`.
 *
 * Responsibilities:
 * - Load the sidebar list, restore the last session and open a session's
 *   transcript with its context chips
 * - Drive one turn: create the session, send, cancel, retry, and re-read the
 *   stored transcript after the run settles
 * - Reduce the AgentEvent stream into store updates
 * - Apply the list operations (rename, pin, delete) and the per-write undo
 *
 * Constraints:
 * - The persisted message list is the truth. Events update display state only;
 *   `done` and the turn promise both end with an authoritative reload.
 * - One conversation streams at most one run; `send` refuses while a run is in
 *   flight, and the database gate in the run loop is the second line.
 * - The store never touches a repository or a provider: it calls the capability
 *   facade handed in by `connect`.
 */

import { create } from 'zustand'
import type {
  InfoService,
  LastOpenedConversationStore,
  LibraryChangesService,
} from '../../../../bootstrap/capabilities'
import type { ConversationService } from '../../../../bootstrap/wiring/conversation'
import type { Conversation } from '../../../../domain/conversation/Conversation'
import type { Attachment } from '../../../../domain/conversation/Attachment'
import {
  assertAttachmentAllowed,
  assertMessageAttachmentsAllowed,
  attachmentKindForMime,
} from '../../../../domain/conversation/Attachment'
import type {
  ConversationGroups,
  ListConversationsOutput,
} from '../../../../application/conversation/listConversations'
import type { Message } from '../../../../domain/conversation/Message'
import type { MessageContext } from '../../../../domain/conversation/MessageContext'
import type { AgentEvent } from '../../../../domain/generation/AgentEvent'
import { isDomainError } from '../../../../domain/shared/DomainError'
import type {
  AttachmentId,
  ChangeRecordId,
  ResumeId,
  RevisionId,
} from '../../../../domain/shared/branded-id'
import { moduleDescriptor } from '../../../../domain/info/InfoModuleKind'
import type { CustomModuleDefinition } from '../../../../domain/info/CustomModule'
import { describeError } from '../../../app/errorMessages'
import type { ReadableError } from '../../../app/errorMessages'
import { showToast } from '../../../app/stores/toastStore'
import { publishWorkspaceSignal } from '../workspaceEvents'
import { useRunStore } from './runStore'
import { noFocus, useWorkspacePanel } from '../../workspace/workspacePanel'

/** How many stored messages one session opens; the newest N, oldest first. */
export const MESSAGE_WINDOW = 2000

/** A chip the composer can send: the stored reference plus the label it shows. */
export interface ComposerContext {
  readonly context: MessageContext
  readonly label: string
}

/**
 * One attachment of the composer. The file is kept while the draft lives so the
 * chip can paint a thumbnail without reading the stored bytes back; a restored
 * draft (after a failed send) carries the stored attachment only and the chip
 * reads its bytes through the capability.
 */
export interface ComposerAttachment {
  readonly attachment: Attachment
  readonly file: File | null
}

/** Loading state of one message attachment, keyed by attachment id. */
export type AttachmentLoadStatus = 'loading' | 'ready' | 'failed'

export interface ConversationServices {
  readonly conversation: ConversationService
  readonly info: InfoService
  readonly lastOpened: LastOpenedConversationStore
  readonly libraryChanges: LibraryChangesService
}

export type ListStatus = 'idle' | 'loading' | 'ready' | 'failed'
export type MessagesStatus = 'idle' | 'loading' | 'ready' | 'failed'

interface ConversationState {
  readonly conversations: readonly Conversation[]
  readonly groups: ConversationGroups | null
  readonly activeId: Conversation['id'] | null
  /** True while the open region is a new session that has no row yet. */
  readonly draft: boolean
  readonly messages: readonly Message[]
  /** Ids the newest reload added; only these play the enter animation. */
  readonly enterIds: ReadonlySet<string>
  /** Stored chips per user message. */
  readonly contextsByMessage: Readonly<Record<string, readonly MessageContext[]>>
  /** Resolved chip labels per information entry. */
  readonly contextEntries: Readonly<Record<string, string>>
  readonly listStatus: ListStatus
  readonly messagesStatus: MessagesStatus
  readonly error: ReadableError | null
  /** The user turn shown while the run has not persisted it yet. */
  readonly pendingUser: {
    readonly text: string
    readonly contexts: readonly MessageContext[]
    readonly attachments: readonly Attachment[]
  } | null
  readonly composer: {
    readonly text: string
    readonly contexts: readonly ComposerContext[]
    readonly attachments: readonly ComposerAttachment[]
  }
  /** Attachment rows the transcript renders, keyed by id. */
  readonly attachmentsById: Readonly<Record<string, Attachment>>
  /** Attachment rows being read for the transcript, keyed by id. */
  readonly attachmentLoad: Readonly<Record<string, AttachmentLoadStatus>>
  /** Number of images being ingested; the composer cannot send while non-zero. */
  readonly attachmentIngesting: number
  /** The last ingest refusal; a chip in the composer shows the reason. */
  readonly attachmentError: ReadableError | null
  readonly undoBusy: ReadonlySet<string>
  readonly undone: ReadonlySet<string>
  /** Increments when another panel attached a context and wants the composer focused. */
  readonly composerFocusRequest: number
  connect(services: ConversationServices | null): void
  loadConversations(): Promise<void>
  /**
   * Starts an empty session. initial is the settle after the first list load:
   * it must not erase a draft or a failure the user already caused.
   */
  startDraft(mode?: 'reset' | 'initial'): void
  openConversation(conversationId: Conversation['id']): Promise<void>
  loadMessagesFor(conversationId: Conversation['id']): Promise<void>
  refreshContextEntries(): Promise<void>
  setComposerText(text: string): void
  addContext(context: MessageContext, label: string): void
  removeContext(context: MessageContext): void
  /** Moves the keyboard to the composer after a chip was attached elsewhere. */
  requestComposerFocus(): void
  /** Validates, ingests and appends the images to the composer. */
  attachFiles(files: readonly File[]): Promise<void>
  removeAttachment(attachmentId: AttachmentId): void
  clearAttachmentError(): void
  /** Reads the rows of the transcript's attachment ids into the cache. */
  ensureAttachments(attachmentIds: readonly AttachmentId[]): Promise<void>
  send(): Promise<void>
  /** Sends a message; used by the composer and by the job-screenshot dialog. */
  sendMessage(
    text: string,
    contexts: readonly MessageContext[],
    attachments?: readonly Attachment[],
  ): Promise<void>
  /** Ingests files for a one-off message (the job screenshot dialog) and sends. */
  sendWithFiles(text: string, files: readonly File[]): Promise<boolean>
  cancel(): Promise<void>
  retry(messageId: Message['id']): Promise<void>
  applyEvent(event: AgentEvent): void
  renameConversation(conversationId: Conversation['id'], title: string): Promise<boolean>
  togglePinned(conversationId: Conversation['id'], pinned: boolean): Promise<boolean>
  removeConversation(conversationId: Conversation['id']): Promise<boolean>
  undoChange(changeId: ChangeRecordId): Promise<boolean>
  undoRevision(resumeId: ResumeId, revisionId: RevisionId): Promise<boolean>
  clearError(): void
}

/**
 * A latest-wins stamp for one stream of async work: `next` starts a generation
 * that supersedes every earlier one, `stamp` borrows the current number for
 * work that only a reset may invalidate, and `current` fails once anything
 * newer has started. One guard per stream, at module scope like the store.
 */
function createLatestGuard(): {
  next(): number
  stamp(): number
  current(stamp: number): boolean
} {
  let generation = 0
  return {
    next: () => {
      generation += 1
      return generation
    },
    stamp: () => generation,
    current: (stamp) => generation === stamp,
  }
}

/** The service object of the root currently mounted; replaced on a rebuild. */
let services: ConversationServices | null = null

/** Makes only the newest transcript read write, whatever settles first. */
const messageReads = createLatestGuard()

/** Makes only the newest list read write. */
const listReads = createLatestGuard()

const EMPTY = {
  conversations: [],
  groups: null,
  activeId: null,
  draft: false,
  messages: [],
  enterIds: new Set<string>(),
  contextsByMessage: {},
  contextEntries: {},
  listStatus: 'idle',
  messagesStatus: 'idle',
  error: null,
  pendingUser: null,
  composer: { text: '', contexts: [], attachments: [] },
  attachmentsById: {},
  attachmentLoad: {},
  attachmentIngesting: 0,
  attachmentError: null,
  undoBusy: new Set<string>(),
  undone: new Set<string>(),
  composerFocusRequest: 0,
} as const satisfies Partial<ConversationState>

/** Drops the ingest results of a composer that was reset while they ran. */
const composerIngests = createLatestGuard()

/** Drops the attachment-row reads of a root that is no longer mounted. */
const attachmentRowReads = createLatestGuard()

/** Serialises composer ingestion so two quick pastes see one draft. */
let attachQueue: Promise<void> = Promise.resolve()

/**
 * Runs one undo to completion: the busy/undone bookkeeping, the toast and the
 * error path are the same for a library change and a resume revision, so the
 * two actions differ only in the call and what follows a successful undo.
 */
async function runUndo(
  key: string,
  run: (current: ConversationServices) => Promise<unknown>,
  afterUndone?: () => void,
): Promise<boolean> {
  const current = services
  if (current === null) return false
  if (useConversationStore.getState().undoBusy.has(key) || useConversationStore.getState().undone.has(key)) {
    return false
  }
  useConversationStore.setState((state) => ({ undoBusy: new Set(state.undoBusy).add(key) }))
  try {
    await run(current)
    useConversationStore.setState((state) => {
      const busy = new Set(state.undoBusy)
      busy.delete(key)
      return {
        undoBusy: busy,
        undone: new Set(state.undone).add(key),
      }
    })
    showToast('success', '已撤销这次修改')
    afterUndone?.()
    return true
  } catch (failure) {
    useConversationStore.setState((state) => {
      const busy = new Set(state.undoBusy)
      busy.delete(key)
      return { undoBusy: busy, error: describeError(failure) }
    })
    return false
  }
}

/** The opens: only the newest request may write what the region shows. */
function contextLabelFor(context: MessageContext, entries: Readonly<Record<string, string>>): string {
  switch (context.kind) {
    case 'entry':
      return entries[context.refId] ?? '信息条目'
    case 'resume':
      return '简历'
    case 'jobPosting':
      return '岗位描述'
  }
}

interface IngestResult {
  readonly accepted: readonly ComposerAttachment[]
  readonly errors: readonly string[]
}

/**
 * Validates the images the composer received and stores them. The rules are the
 * attachment domain's (MIME whitelist, per-file ceiling, per-message count and
 * total); a file that fails one rule is reported and the rest are still tried,
 * so dropping five files adds the valid ones and names what was refused.
 */
async function ingestImageFiles(
  conversation: ConversationService,
  files: readonly File[],
  existing: readonly Attachment[],
): Promise<IngestResult> {
  const accepted: ComposerAttachment[] = []
  const errors: string[] = []
  for (const file of files) {
    const label = file.name === '' ? '剪贴板图片' : `「${file.name}」`
    try {
      if (attachmentKindForMime(file.type) !== 'image') {
        errors.push(`${label}不是支持的图片格式，请使用 JPG、PNG、WebP 或 GIF。`)
        continue
      }
      assertAttachmentAllowed(file.type, file.size)
      assertMessageAttachmentsAllowed([
        ...existing.map((attachment) => ({
          mimeType: attachment.mimeType,
          byteSize: attachment.byteSize,
        })),
        ...accepted.map((entry) => ({
          mimeType: entry.attachment.mimeType,
          byteSize: entry.attachment.byteSize,
        })),
        { mimeType: file.type, byteSize: file.size },
      ])
      const bytes = new Uint8Array(await file.arrayBuffer())
      const attachment = await conversation.ingestAttachment({
        kind: 'image',
        mimeType: file.type,
        bytes,
      })
      const alreadyAttached =
        existing.some((known) => known.id === attachment.id) ||
        accepted.some((entry) => entry.attachment.id === attachment.id)
      if (!alreadyAttached) accepted.push({ attachment, file })
    } catch (failure) {
      // The domain's refusal names the limit that was crossed; the generic
      // code-to-text mapping would collapse it to "附件超出大小限制" and lose
      // which rule and which file the reader has to fix.
      errors.push(
        `${label}${
          isDomainError(failure) ? failure.message : describeError(failure).message
        }`,
      )
    }
  }
  return { accepted, errors }
}

/**
 * Whether the listing that just resolved proves the open session is gone. A read
 * can prove that only for the selection it started after: a session created or
 * opened while it was in flight is absent even though its row exists.
 */
function listingProvesOpenSessionDeleted(
  listed: ListConversationsOutput,
  activeId: Conversation['id'],
  selectedBeforeRead: Conversation['id'] | null,
): boolean {
  if (activeId !== selectedBeforeRead) return false
  return !listed.conversations.some((conversation) => conversation.id === activeId)
}

export const useConversationStore = create<ConversationState>((set, get) => ({
  ...EMPTY,

  requestComposerFocus() {
    set({ composerFocusRequest: get().composerFocusRequest + 1 })
  },

  connect(next) {
    if (services === next) return
    services = next
    useRunStore.getState().reset()
    messageReads.next()
    listReads.next()
    composerIngests.next()
    attachmentRowReads.next()
    set({ ...EMPTY })
    if (next === null) return
    void get().loadConversations()
  },

  async loadConversations() {
    const current = services
    if (current === null) return
    const generation = listReads.next()
    // Captured before the await: only a selection that predates the answer can
    // be judged by it.
    const selectedBeforeRead = get().activeId
    set({ listStatus: 'loading' })
    let listed: ListConversationsOutput
    try {
      listed = await current.conversation.listConversations()
    } catch (failure) {
      if (!listReads.current(generation)) return
      set({ listStatus: 'failed', error: describeError(failure) })
      return
    }
    if (!listReads.current(generation)) return
    set({
      conversations: listed.conversations,
      groups: listed.groups,
      listStatus: 'ready',
    })
    const activeId = get().activeId
    if (activeId !== null) {
      // A session deleted elsewhere (or by this window) leaves the region empty
      // rather than showing a transcript that no longer has a row.
      if (listingProvesOpenSessionDeleted(listed, activeId, selectedBeforeRead)) {
        get().startDraft()
      }
      return
    }
    if (get().draft) return
    // Window continuity, not a preference: the conversation area owns the
    // session the window restores, so restoring it does not rewrite the
    // settings aggregate. A store with no answer falls through to the newest
    // conversation below.
    const lastOpenedId = current.lastOpened.read()
    const preferred =
      listed.conversations.find((conversation) => conversation.id === lastOpenedId) ??
      listed.conversations[0]
    if (preferred === undefined) {
      // The empty library is not a user action; a failure already shown for a
      // send must stay visible instead of being cleared by this settle.
      get().startDraft('initial')
      return
    }
    await get().openConversation(preferred.id)
  },

  startDraft(mode = 'reset') {
    if (mode === 'reset') useWorkspacePanel.getState().choose('new', noFocus)
    messageReads.next()
    composerIngests.next()
    useRunStore.getState().reset()
    publishWorkspaceSignal({ kind: 'runSettled' })
    set({
      activeId: null,
      draft: true,
      messages: [],
      messagesStatus: 'idle',
      pendingUser: null,
      ...(mode === 'reset' ? { error: null } : {}),
      enterIds: new Set<string>(),
      composer: { text: '', contexts: [], attachments: [] },
      attachmentError: null,
    })
  },

  async openConversation(conversationId) {
    const current = services
    if (current === null) return
    messageReads.next()
    useRunStore.getState().reset()
    publishWorkspaceSignal({ kind: 'runSettled' })
    set({
      activeId: conversationId,
      draft: false,
      messages: [],
      messagesStatus: 'loading',
      pendingUser: null,
      error: null,
      enterIds: new Set<string>(),
    })
    // Recorded where the conversation area owns it: a window-continuity value,
    // not a settings preference.
    current.lastOpened.write(conversationId)
    await Promise.all([get().loadMessagesFor(conversationId), get().refreshContextEntries()])
  },

  async loadMessagesFor(conversationId) {
    const current = services
    if (current === null) return
    if (get().activeId !== conversationId) return
    const generation = messageReads.next()
    const firstLoad = get().messages.length === 0
    try {
      const [messages, contexts] = await Promise.all([
        current.conversation.listMessages(conversationId, MESSAGE_WINDOW),
        current.conversation.listMessageContexts(conversationId, MESSAGE_WINDOW),
      ])
      if (!messageReads.current(generation) || get().activeId !== conversationId) return
      const previousIds = new Set(get().messages.map((message) => message.id))
      const enterIds = firstLoad
        ? new Set<string>()
        : new Set(
            messages
              .filter((message) => !previousIds.has(message.id))
              .map((message) => message.id),
          )
      set({
        messages,
        messagesStatus: 'ready',
        enterIds,
        contextsByMessage: Object.fromEntries(contexts),
      })
    } catch (failure) {
      if (!messageReads.current(generation) || get().activeId !== conversationId) return
      set({ messagesStatus: 'failed', error: describeError(failure) })
    }
  },

  async refreshContextEntries() {
    const current = services
    if (current === null) return
    try {
      const library = await current.info.listEntries({})
      const labels: Record<string, string> = {}
      for (const entry of library.entries) {
        const customModule: CustomModuleDefinition | undefined =
          entry.customModuleId === null
            ? undefined
            : library.customModules.find((module) => module.id === entry.customModuleId)
        labels[entry.id] = `${moduleDescriptor(entry.moduleKind, customModule ?? null).label}：${entry.title}`
      }
      set({ contextEntries: labels })
    } catch (failure) {
      // A chip without a resolved label still names its kind; the failure is
      // reported once through the conversation error rather than per chip.
      set({ error: describeError(failure) })
    }
  },

  setComposerText(text) {
    set((state) => ({ composer: { ...state.composer, text } }))
  },

  addContext(context, label) {
    set((state) => {
      const exists = state.composer.contexts.some(
        (chip) => chip.context.kind === context.kind && chip.context.refId === context.refId,
      )
      if (exists) return state
      return {
        composer: {
          ...state.composer,
          contexts: [...state.composer.contexts, { context, label }],
        },
      }
    })
  },

  removeContext(context) {
    set((state) => ({
      composer: {
        ...state.composer,
        contexts: state.composer.contexts.filter(
          (chip) => !(chip.context.kind === context.kind && chip.context.refId === context.refId),
        ),
      },
    }))
  },

  attachFiles(files) {
    if (services === null || files.length === 0) return Promise.resolve()
    const generation = composerIngests.stamp()
    const run = async (): Promise<void> => {
      if (!composerIngests.current(generation) || services === null) return
      const current = services
      const existing = get().composer.attachments.map((entry) => entry.attachment)
      set((state) => ({
        attachmentIngesting: state.attachmentIngesting + files.length,
        attachmentError: null,
      }))
      const { accepted, errors } = await ingestImageFiles(current.conversation, files, existing)
      if (!composerIngests.current(generation)) return
      set((state) => ({
        attachmentIngesting: Math.max(0, state.attachmentIngesting - files.length),
        composer:
          accepted.length === 0
            ? state.composer
            : {
                ...state.composer,
                attachments: [...state.composer.attachments, ...accepted],
              },
        attachmentError:
          errors.length === 0 ? null : { message: errors.join(' '), blockers: [] },
      }))
    }
    // Two quick pastes must not both validate against the same draft: the
    // second runs after the first appended its images, so the count and the
    // total still hold.
    const queued = attachQueue.then(run, run)
    attachQueue = queued.catch(() => undefined)
    return queued
  },

  removeAttachment(attachmentId) {
    set((state) => ({
      composer: {
        ...state.composer,
        attachments: state.composer.attachments.filter(
          (entry) => entry.attachment.id !== attachmentId,
        ),
      },
    }))
  },

  clearAttachmentError() {
    set({ attachmentError: null })
  },

  async ensureAttachments(attachmentIds) {
    const current = services
    if (current === null || attachmentIds.length === 0) return
    const generation = attachmentRowReads.stamp()
    const state = get()
    const missing = [...new Set(attachmentIds)].filter(
      (id) => state.attachmentsById[id] === undefined && state.attachmentLoad[id] !== 'loading',
    )
    if (missing.length === 0) return
    set((current2) => ({
      attachmentLoad: {
        ...current2.attachmentLoad,
        ...Object.fromEntries(missing.map((id) => [id, 'loading' as const])),
      },
    }))
    try {
      const found = await current.conversation.listAttachments(missing)
      if (!attachmentRowReads.current(generation)) return
      set((current2) => {
        const attachmentsById = { ...current2.attachmentsById }
        const attachmentLoad = { ...current2.attachmentLoad }
        for (const attachment of found) {
          attachmentsById[attachment.id] = attachment
          attachmentLoad[attachment.id] = 'ready'
        }
        for (const id of missing) {
          if (attachmentsById[id] === undefined) attachmentLoad[id] = 'failed'
        }
        return { attachmentsById, attachmentLoad }
      })
    } catch {
      if (!attachmentRowReads.current(generation)) return
      set((current2) => ({
        attachmentLoad: {
          ...current2.attachmentLoad,
          ...Object.fromEntries(missing.map((id) => [id, 'failed' as const])),
        },
      }))
    }
  },

  async send() {
    const state = get()
    if (useRunStore.getState().status !== 'idle') return
    const contexts = state.composer.contexts.map((chip) => chip.context)
    const attachments = state.composer.attachments.map((entry) => entry.attachment)
    if (state.composer.text.trim() === '' && attachments.length === 0) return
    // The composer is cleared once the turn is known to be on its way; a failure
    // before that point leaves the draft where the user can send it again.
    await get().sendMessage(state.composer.text, contexts, attachments)
  },

  async sendWithFiles(text, files) {
    const current = services
    if (current === null) return false
    const generation = composerIngests.stamp()
    set((state) => ({
      attachmentIngesting: state.attachmentIngesting + files.length,
      attachmentError: null,
    }))
    const { accepted, errors } = await ingestImageFiles(current.conversation, files, [])
    if (!composerIngests.current(generation)) return false
    set((state) => ({
      attachmentIngesting: Math.max(0, state.attachmentIngesting - files.length),
      attachmentError:
        errors.length === 0 ? null : { message: errors.join(' '), blockers: [] },
    }))
    if (errors.length > 0 || accepted.length === 0) return false
    await get().sendMessage(
      text,
      [],
      accepted.map((entry) => entry.attachment),
    )
    return true
  },

  async sendMessage(text, contexts, attachments = []) {
    const current = services
    if (current === null) return
    if (useRunStore.getState().status !== 'idle') return
    const clean = text.trim()
    if (clean === '' && attachments.length === 0) return
    let conversationId = get().activeId
    const panel = useWorkspacePanel.getState()
    const focus = panel.focuses[conversationId ?? 'new'] ?? noFocus
    set({ error: null })
    if (conversationId === null) {
      try {
        const created = await current.conversation.createConversation({})
        conversationId = created.id
        set({ activeId: created.id, draft: false })
        current.lastOpened.write(created.id)
      } catch (failure) {
        // The draft is untouched: the text, its chips and its place in the
        // composer are exactly what the user handed over.
        set({ error: describeError(failure) })
        return
      }
    }
    set({
      composer: { text: '', contexts: [], attachments: [] },
      pendingUser: { text: clean, contexts, attachments },
      attachmentError: null,
    })
    // Reference chips are read-only. Browsing the canvas does not grant edit access.
    if (panel.focuses.new === focus) {
      panel.choose(conversationId, focus)
      panel.choose('new', noFocus)
    }
    const activeResumeId = focus.resume
    const supplied = focus.job === null ? contexts : [
      { kind: 'jobPosting' as const, refId: focus.job }, ...contexts.filter((c) => c.kind !== 'jobPosting'),
    ]
    useRunStore.getState().begin(conversationId)
    try {
      await current.conversation.runTurn(
        {
          conversationId,
          userMessage: {
            conversationId,
            kind: 'user',
            markdown: clean,
            contexts: supplied,
            attachmentIds: attachments.map((attachment) => attachment.id),
          },
          editMode: focus.mode,
          instruction: `简历正文语言：${focus.language}。`,
          model: null,
          activeResumeId,
        },
        (event) => get().applyEvent(event),
      )
    } catch (failure) {
      set({ error: describeError(failure) })
      if (!useRunStore.getState().started) {
        // Nothing was persisted before the failure: the draft stays usable,
        // including the chips and images the user attached to it.
        set({
          composer: {
            text: clean,
            contexts: contexts.map((context) => ({
              context,
              label: contextLabelFor(context, get().contextEntries),
            })),
            attachments: attachments.map((attachment) => ({
              attachment,
              file: null,
            })),
          },
          pendingUser: null,
        })
      }
    } finally {
      const started = useRunStore.getState().started
      useRunStore.getState().finish()
      publishWorkspaceSignal({ kind: 'runSettled' })
      await Promise.all([get().loadMessagesFor(conversationId), get().loadConversations()])
      if (started) set({ pendingUser: null })
    }
  },

  async cancel() {
    const current = services
    const conversationId = get().activeId
    if (current === null || conversationId === null) return
    if (useRunStore.getState().status !== 'running') return
    useRunStore.getState().markCancelling()
    try {
      await current.conversation.cancelRun({ conversationId })
    } catch (failure) {
      set({ error: describeError(failure) })
    }
  },

  async retry(messageId) {
    const current = services
    const conversationId = get().activeId
    if (current === null || conversationId === null) return
    if (useRunStore.getState().status !== 'idle') return
    set({ error: null, pendingUser: null })
    useRunStore.getState().begin(conversationId)
    try {
      await current.conversation.retryRun(
        { conversationId, messageId },
        (event) => get().applyEvent(event),
      )
    } catch (failure) {
      set({ error: describeError(failure) })
    } finally {
      useRunStore.getState().finish()
      publishWorkspaceSignal({ kind: 'runSettled' })
      await Promise.all([get().loadMessagesFor(conversationId), get().loadConversations()])
    }
  },

  applyEvent(event) {
    useRunStore.getState().applyEvent(event)
    // The workspace panels follow the same stream the transcript reduces. The
    // bus keeps this store from importing the information and resume features.
    publishWorkspaceSignal({ kind: 'agentEvent', event })
    switch (event.type) {
      case 'runStarted':
        set({ pendingUser: null })
        void get().loadMessagesFor(event.conversationId)
        return
      case 'toolStart':
      case 'toolEnd': {
        const conversationId = get().activeId
        if (conversationId !== null) void get().loadMessagesFor(conversationId)
        return
      }
      case 'error':
        set({ error: { message: event.message, blockers: [] } })
        return
      case 'done': {
        const conversationId = get().activeId
        if (conversationId !== null) void get().loadMessagesFor(conversationId)
        void get().loadConversations()
        return
      }
      case 'changeRecorded': {
        const conversation = get().activeId
        const panel = useWorkspacePanel.getState()
        if (conversation && event.resumeId && !panel.focuses[conversation]?.resume) {
          panel.choose(conversation, { resume: event.resumeId })
        }
        return
      }
      case 'textDelta':
      case 'turnStarted':
      case 'usage':
        return
    }
    // Every member is named, the ignored ones deliberately; a new event type
    // is a compile error here until this store decides where it belongs.
    event satisfies never
  },

  async renameConversation(conversationId, title) {
    const current = services
    if (current === null) return false
    try {
      await current.conversation.renameConversation({ conversationId, title })
      await get().loadConversations()
      return true
    } catch (failure) {
      const readable = describeError(failure)
      set({ error: readable })
      showToast('danger', readable.message)
      return false
    }
  },

  async togglePinned(conversationId, pinned) {
    const current = services
    if (current === null) return false
    try {
      await current.conversation.togglePinned({ conversationId, pinned })
      await get().loadConversations()
      return true
    } catch (failure) {
      const readable = describeError(failure)
      set({ error: readable })
      showToast('danger', readable.message)
      return false
    }
  },

  async removeConversation(conversationId) {
    const current = services
    if (current === null) return false
    if (get().activeId === conversationId && useRunStore.getState().status !== 'idle') {
      // The run still writes to this conversation; deleting the row under it
      // would turn its next message write into a foreign-key failure.
      const blocked = { message: '请先停止生成，再删除这段对话。', blockers: [] }
      set({ error: blocked })
      showToast('danger', blocked.message)
      return false
    }
    try {
      const fallback =
        get().conversations.find((conversation) => conversation.id !== conversationId) ?? null
      await current.conversation.deleteConversation({ conversationId })
      set((state) => ({
        conversations: state.conversations.filter(
          (conversation) => conversation.id !== conversationId,
        ),
      }))
      if (get().activeId === conversationId) {
        if (fallback === null) get().startDraft()
        else await get().openConversation(fallback.id)
      } else {
        await get().loadConversations()
      }
      return true
    } catch (failure) {
      const readable = describeError(failure)
      set({ error: readable })
      showToast('danger', readable.message)
      return false
    }
  },

  async undoChange(changeId) {
    return runUndo(changeId, (current) => current.libraryChanges.undo({ changeId }), () => {
      void get().refreshContextEntries()
      publishWorkspaceSignal({ kind: 'changesUndone', scope: 'library' })
    })
  },

  async undoRevision(resumeId, revisionId) {
    return runUndo(
      revisionId,
      (current) => current.libraryChanges.undoRevision({ resumeId, revisionId }),
      () => publishWorkspaceSignal({ kind: 'changesUndone', scope: 'resume' }),
    )
  },

  clearError() {
    set({ error: null })
  },
}))

/** The chip label a stored context shows, given the resolved entry titles. */
export function labelForContext(
  context: MessageContext,
  contextEntries: Readonly<Record<string, string>>,
): string {
  return contextLabelFor(context, contextEntries)
}
