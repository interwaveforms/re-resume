/**
 * @file projectProfileBackup
 * @description Project a validated local export into a portable, read-only profile archive.
 * The archive is deliberately not a restore document. Never copy the global table map:
 * new settings, providers and unrecognised studio keys are private by default.
 */
import { z } from 'zod'
import type { BackupDocument, BackupRow, BackupTables } from '../../domain/backup/BackupDocument'
import { isInfoModuleKind } from '../../domain/info/InfoModuleKind'
import { initialDirectory, spaceOf } from '../../domain/workspace/Workspace'
import type { Directory, Space } from '../../domain/workspace/Workspace'
import { parseDirectory } from '../workspace/directory'

export const PROFILE_PACKAGE_MARKER = 're-resume-profile'

type CurrentSpace = Pick<Space, 'id' | 'profileId'>
type Membership = (id: unknown) => boolean
const idList = z.object({ v: z.literal(1), data: z.array(z.string()) })
const proposal = z.object({
  base: z.record(z.string(), z.unknown()),
  draft: z.record(z.string(), z.unknown()),
  run: z.string(),
})

function membership(rows: readonly BackupRow[]): Membership {
  const ids = new Set(rows.map((row) => row.id))
  return (id) => typeof id === 'string' && ids.has(id)
}

function link(id: unknown, included: Membership) {
  return typeof id === 'string' && included(id) ? id : null
}

function readDirectory(rows: readonly BackupRow[], current: CurrentSpace) {
  const directories = rows.filter((row) => row.id === 'directory')
  const saved = directories[0]
  // A database upgraded from the single-space build has no directory until its first edit.
  const directory = saved ? parseDirectory(JSON.parse(String(saved.state_json))) : initialDirectory()
  const active = directory.spaces.find((space) => space.id === directory.active)
  if (directories.length > 1 || active?.id !== current.id || active.profileId !== current.profileId) {
    throw new Error('当前身份或工作空间已变更，请重新打开设置再导出。')
  }
  return { directory, version: saved?.version ?? 1, profileId: active.profileId }
}

function profileDirectory(directory: Directory, profileId: string, spaces: Set<string>, entry: Membership): Directory {
  return {
    active: directory.active,
    profiles: directory.profiles.filter((p) => p.id === profileId),
    spaces: directory.spaces.filter((s) => spaces.has(s.id)).map((s) => ({
      ...s, selected: s.selected.filter(entry), modules: s.modules.filter(isInfoModuleKind),
    })),
    privateEntries: directory.privateEntries.filter(entry),
    materials: directory.materials.filter((m) => spaces.has(m.spaceId) && spaceOf(m.id) === m.spaceId)
      .map((m) => ({
        ...m,
        facts: m.facts.filter((fact) => spaceOf(fact.id) === m.spaceId)
          .map((fact) => ({ ...fact, entry: link(fact.entry, entry) })),
      })),
  }
}

/** A frozen document can contain full entry snapshots, not just foreign keys. Never
 * detach an offending key and leave the corresponding text or rendered file behind. */
function checkDocument(value: unknown, owns: Membership, images: Set<string>, key = ''): void {
  if (Array.isArray(value)) {
    for (const item of value) checkDocument(item, owns, images, key)
  } else if (value && typeof value === 'object') {
    for (const [field, item] of Object.entries(value)) {
      // Custom field names and values are user text, not structural references.
      if (field !== 'fields') checkDocument(item, owns, images, field)
    }
  } else if (typeof value === 'string') {
    if (key === 'attachmentId') images.add(value)
    if (key === 'id' && (value === 'header' || value === 'summary')) return
    if (key === 'id' || key === 'sourceRevision' || key === 'run' || key === 'entryIds' ||
        (key.endsWith('Id') && key !== 'templateId' && key !== 'fontPairId')) {
      const id = key === 'id' ? value.replace(/^(?:entry|section|free|missing):/u, '') : value
      if (!owns(id)) throw new Error('简历中存在跨身份引用，未生成资料包。请检查简历及历史版本。')
    }
  }
}

function editionKey(row: BackupRow) {
  return JSON.stringify([row.workspace_id, row.digest])
}

export function projectProfileBackup(document: BackupDocument, current: CurrentSpace) {
  const rows = (table: string) => document.tables[table] ?? []
  const studio = rows('studio_state')
  const { directory, profileId, version } = readDirectory(studio, current)
  const spaces = new Set(directory.spaces.filter((s) => s.profileId === profileId).map((s) => s.id))
  const owns = (id: unknown) => typeof id === 'string' && id !== '' && spaces.has(spaceOf(id))
  const owned = (table: string) => rows(table).filter((row) => owns(row.id))
  const modules = owned('custom_module')
  const module = membership(modules)
  const entries = owned('info_entry').filter((row) => row.custom_module_id === null || module(row.custom_module_id))
  const entry = membership(entries)
  const conversations = owned('conversation')
  const conversation = membership(conversations)
  const resumes = owned('resume')
  const resume = membership(resumes)
  const jobs = owned('job_posting')
  const job = membership(jobs)
  const runs = owned('agent_run').filter((row) => row.conversation_id === null || conversation(row.conversation_id))
  const run = membership(runs)
  const messages = owned('message').filter((row) => conversation(row.conversation_id))
  const message = membership(messages)
  const revisions = owned('resume_revision').filter((row) => resume(row.resume_id))
  const revision = membership(revisions)
  const snapshots = owned('resume_snapshot').filter((row) => resume(row.resume_id))
  const images = new Set<string>()
  const check = (raw: unknown) => checkDocument(JSON.parse(String(raw)), owns, images)
  for (const row of resumes) if (row.target_job_json !== null) check(row.target_job_json)
  for (const row of revisions) check(row.state_json)
  for (const row of snapshots) {
    check(row.frozen_state_json)
    check(row.materialized_json)
  }

  // Milestones deliberately outlive their source resume. A digest alone is not a file key.
  const editions = owned('resume_edition').filter((row) =>
    row.workspace_id === spaceOf(String(row.id)) && row.workspace_id === spaceOf(String(row.resume_id)))
  for (const row of editions) check(row.snapshot_json)
  const keys = new Set(editions.filter((row) => row.digest !== null).map(editionKey))
  const files = rows('edition_file').filter((row) => keys.has(editionKey(row)))
  if (files.length !== keys.size) throw new Error('历史版本的导出文件不完整，未生成资料包。')

  const scoped = profileDirectory(directory, profileId, spaces, entry)
  const state: BackupRow[] = [{ id: 'directory', version, state_json: JSON.stringify(scoped) }]
  for (const row of studio) {
    if (typeof row.id !== 'string' || !row.id.startsWith('review:') || !resume(row.id.slice(7))) continue
    const review = proposal.safeParse(JSON.parse(String(row.state_json)))
    if (!review.success) continue // A resolved review is stored as an empty object.
    checkDocument(review.data, owns, images)
    state.push({ id: row.id, version: row.version ?? 1, state_json: JSON.stringify(review.data) })
  }

  const attachments = owned('attachment')
  const attachment = membership(attachments)
  const links = rows('message_attachment').filter((row) => message(row.message_id) && attachment(row.attachment_id))
  for (const row of links) images.add(String(row.attachment_id))
  const postings = jobs.map((row) => {
    const list = idList.parse(JSON.parse(String(row.image_attachment_ids)))
    const data = list.data.filter(attachment)
    for (const id of data) images.add(id)
    return {
      ...row, image_attachment_ids: JSON.stringify({ v: list.v, data }),
      conversation_id: link(row.conversation_id, conversation), resume_id: link(row.resume_id, resume),
      parsed_by_run_id: link(row.parsed_by_run_id, run),
    }
  })
  const included = attachments.filter((row) => images.has(String(row.id)))
  const payloads = new Map(document.attachments.map((file) => [file.row.id, file]))
  const bytes = included.map((row) => {
    const file = payloads.get(row.id)
    if (!file || file.row.storage_name !== row.storage_name || file.row.sha256 !== row.sha256) {
      throw new Error('附件与文件记录不一致，未生成资料包。')
    }
    return { row, bytesBase64: file.bytesBase64 }
  })

  // Keep audit metadata but not diagnostics, raw tool calls, deleted data or provider choices.
  const changes = owned('change_record').filter((row) => owns(row.entity_id) ||
    (row.op === 'infoEntry.reorder' && isInfoModuleKind(row.entity_id)) ||
    (row.op === 'customModule.reorder' && row.entity_id === 'customModules'))
  const change = membership(changes)
  const contexts = new Map([['entry', entry], ['resume', resume], ['jobPosting', job]])
  const tables: BackupTables = {
    studio_state: state, custom_module: modules,
    info_entry: entries.map((row) => ({ ...row, source_run_id: link(row.source_run_id, run) })),
    change_record: changes.map(({ before_json: _before, after_json: _after, ...row }) => ({
      ...row, run_id: link(row.run_id, run), conversation_id: link(row.conversation_id, conversation),
    })),
    conversation: conversations.map(({ provider_id: _provider, model_id: _model, ...row }) => ({
      ...row, active_resume_id: link(row.active_resume_id, resume),
    })),
    message: messages.map(({ error_text: _error, tool_json: _tool, ...row }) => ({
      ...row, run_id: link(row.run_id, run),
    })),
    message_context: rows('message_context').filter((row) =>
      message(row.message_id) && contexts.get(String(row.kind))?.(row.ref_id)),
    message_attachment: links, attachment: included, job_posting: postings,
    agent_run: runs.map(({ error_text: _error, ...row }) => ({
      ...row, resume_id: link(row.resume_id, resume), job_posting_id: link(row.job_posting_id, job),
    })),
    tool_invocation: owned('tool_invocation')
      .filter((row) => run(row.run_id) && (row.message_id === null || message(row.message_id)))
      .map(({ args_json: _args, result_summary_json: _summary, ...row }) => {
        const list = idList.parse(JSON.parse(String(row.change_ids_json)))
        return {
          ...row, revision_id: link(row.revision_id, revision),
          change_ids_json: JSON.stringify({ v: list.v, data: list.data.filter(change) }),
        }
      }),
    resume: resumes.map((row) => ({
      ...row, conversation_id: link(row.conversation_id, conversation),
      current_revision_id: link(row.current_revision_id, revision),
    })),
    resume_revision: revisions.map((row) => ({ ...row, run_id: link(row.run_id, run) })),
    resume_snapshot: snapshots, resume_edition: editions, edition_file: files,
  }
  return {
    app: PROFILE_PACKAGE_MARKER, v: 1, schemaVersion: document.schemaVersion,
    exportedAt: document.exportedAt, profileId, tables, attachments: bytes,
  } as const
}
