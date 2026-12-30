/**
 * @file workspaceScope
 * @description Scope both lookups and mutations before the UI and agent share the ports.
 * Linking a job or a reference never grants write access to a different workspace.
 */
import type { WorkspaceSession } from '../../application/workspace/directory'
import type { ResumeRepository } from '../../domain/resume/ports/ResumeRepository'
import type { ConversationRepositories } from './conversation'

export function scopeResumes(repo: ResumeRepository, session: WorkspaceSession): ResumeRepository {
  return {
    listAll: async () => (await repo.listAll()).filter((item) => session.owns(item.id)),
    findById: async (id) => (session.owns(id) ? repo.findById(id) : null),
    insertWithInitialRevision: (item, revision) => {
      session.require(item.id)
      if (item.targetJob?.jobPostingId) session.require(item.targetJob.jobPostingId)
      if (item.conversationId) session.require(item.conversationId)
      return repo.insertWithInitialRevision(item, revision)
    },
    saveDocument: (id, state, change, expected) =>
      repo.saveDocument(session.require(id), state, change, expected),
    moveCursor: (id, revision) => repo.moveCursor(session.require(id), session.require(revision)),
    listRevisions: (id) => repo.listRevisions(session.require(id)),
    readRevision: async (id) => (session.owns(id) ? repo.readRevision(id) : null),
    findSnapshotById: async (id) => (session.owns(id) ? repo.findSnapshotById(id) : null),
    appendSnapshot: (item, expected) => {
      session.require(item.resumeId)
      return repo.appendSnapshot(item, expected)
    },
    updateMetadata: (id, patch, now) => {
      if (patch.targetJob?.jobPostingId) session.require(patch.targetJob.jobPostingId)
      if (patch.conversationId) session.require(patch.conversationId)
      return repo.updateMetadata(session.require(id), patch, now)
    },
    delete: (id) => repo.delete(session.require(id)),
  }
}

export function scopeChat(
  source: ConversationRepositories,
  session: WorkspaceSession,
): ConversationRepositories {
  const { conversations, messages, jobPostings, attachments, runs, invocations, messageContexts } =
    source
  const own = <T extends { readonly id: string }>(item: T) => {
    session.require(item.id)
    return item
  }
  const visible = (item: { readonly id: string }) => session.owns(item.id)
  const message = <T extends { readonly id: string; readonly conversationId: string }>(item: T) => {
    session.require(item.conversationId)
    return own(item)
  }
  return {
    fileStore: source.fileStore,
    conversations: {
      listAll: async () => (await conversations.listAll()).filter(visible),
      findById: async (id) => (session.owns(id) ? conversations.findById(id) : null),
      insert: (item) => conversations.insert(own(item)),
      update: (item) => conversations.update(own(item)),
      delete: (id) => conversations.delete(session.require(id)),
    },
    messages: {
      listByConversation: (id, limit) => messages.listByConversation(session.require(id), limit),
      findBySeq: (id, seq) => messages.findBySeq(session.require(id), seq),
      findById: async (id) => (session.owns(id) ? messages.findById(id) : null),
      nextSeq: (id) => messages.nextSeq(session.require(id)),
      insert: (item) => messages.insert(message(item)),
      update: (item) => messages.update(message(item)),
      deleteAfter: (id, seq) => messages.deleteAfter(session.require(id), seq),
      createRun: (run) => messages.createRun(own(run)),
    },
    messageContexts: {
      listByMessage: (id) => messageContexts.listByMessage(session.require(id)),
      insertAll: (rows) => {
        for (const row of rows) session.require(row.messageId)
        return messageContexts.insertAll(rows)
      },
    },
    jobPostings: {
      listRecent: async (limit) =>
        (await jobPostings.listRecent(2147483647)).filter(visible).slice(0, limit),
      findById: async (id) => (session.owns(id) ? jobPostings.findById(id) : null),
      insert: (item) => jobPostings.insert(own(item)),
      save: (item) => jobPostings.save(own(item)),
    },
    attachments: {
      findBySha256: async (hash) => {
        const row = await attachments.findBySha256(hash)
        return row && visible(row) ? row : null
      },
      findById: async (id) => (session.owns(id) ? attachments.findById(id) : null),
      listByIds: (ids) => attachments.listByIds(ids.filter(session.owns)),
      insert: (item) => attachments.insert(own(item)),
    },
    runs: {
      findById: async (id) => (session.owns(id) ? runs.findById(id) : null),
      listRunning: async () => (await runs.listRunning()).filter(visible),
      findRunningByConversation: (id) => runs.findRunningByConversation(session.require(id)),
      create: (run) => runs.create(own(run)),
      save: (run) => runs.save(own(run)),
    },
    invocations: {
      listByRun: (id) => invocations.listByRun(session.require(id)),
      record: (item) => {
        session.require(item.runId)
        return invocations.record(item)
      },
    },
  }
}
