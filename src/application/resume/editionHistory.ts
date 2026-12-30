/**
 * @file editionHistory
 * @description Save and restore independent resume milestones. Capture and
 * rendering share one materialization. Recovery creates a new draft even when
 * the source is gone, or appends a checked revision to the same mutable draft.
 */

import type { EditionSnapshot, EditionStore, EditionSummary } from '../../domain/resume/ports/EditionStore'
import { normalizeResumeTitle } from '../../domain/resume/Resume'
import type { Resume } from '../../domain/resume/Resume'
import { validateResumeDocument } from '../../domain/resume/DocumentState'
import type { ResumeDocumentState } from '../../domain/resume/DocumentState'
import type { ResumeId, RevisionId } from '../../domain/shared/branded-id'
import type { Revision } from '../../domain/resume/Revision'
import { commitResumeChange } from './commitResumeChange'
import type { DuplicateResumeDeps, DuplicateResumeOutput } from './duplicateResume'
import { draftFromDocument } from './duplicateResume'
import type { MaterializedResume, ResumeContentDeps } from './resumeSource'
import { capturedState, changeMeta, loadMaterializedResume, loadResume } from './resumeSource'

export interface EditionHistory {
  list(resumeId?: ResumeId): Promise<readonly EditionSummary[]>
  saveVersion(resumeId: ResumeId, label: string): Promise<void>
  read(id: string): Promise<EditionSnapshot>
  restoreDraft(id: string): Promise<DuplicateResumeOutput>
  restoreRevision(id: string, resumeId: ResumeId, expectedRevision: RevisionId): Promise<Revision>
  setDelivered(id: string, delivered: boolean): Promise<void>
}

export function editionSnapshotOf(resume: Resume, loaded: MaterializedResume): EditionSnapshot {
  return {
    title: resume.title,
    targetJob: resume.targetJob,
    sourceRevision: resume.currentRevision,
    frozen: resume.status === 'frozen',
    document: capturedState(loaded.input),
    materialized: loaded.document,
  }
}

export function createEditionHistory(
  deps: ResumeContentDeps & DuplicateResumeDeps,
  store: EditionStore,
): EditionHistory {
  async function read(id: string, resumeId?: ResumeId): Promise<EditionSnapshot> {
    const snapshot = await store.readSnapshot(id, resumeId)
    if (!snapshot) throw new Error('未找到这份历史版本。')
    return snapshot
  }
  return {
    list: (resumeId) => store.list(resumeId),
    read,
    async saveVersion(resumeId, label) {
      const resume = await loadResume(deps.resumes, resumeId)
      const loaded = await loadMaterializedResume(deps, resume)
      await store.append({
        id: deps.ids.next(), resumeId, kind: 'version', createdAt: deps.clock.now(),
        label: normalizeResumeTitle(label.trim() || resume.title),
        snapshot: editionSnapshotOf(resume, loaded),
      })
    },
    async restoreDraft(id) {
      const source = await read(id)
      validateResumeDocument(source.document)
      requirePinnedEdition(source.document)
      return draftFromDocument(deps, source)
    },
    async restoreRevision(id, resumeId, expectedRevision) {
      const source = await read(id, resumeId)
      requirePinnedEdition(source.document)
      return commitResumeChange(deps, resumeId, {
        ...changeMeta('从版本历史恢复'),
        next: () => source.document,
      }, expectedRevision)
    },
    setDelivered: (id, delivered) => store.setDelivered(id, delivered ? deps.clock.now() : null),
  }
}

/**
 * Legacy frozen snapshots predate captured entry values. Their stored render
 * can be previewed, but rebuilding a draft would resolve current library rows
 * and silently substitute different content.
 */
function requirePinnedEdition(document: ResumeDocumentState): void {
  const pinned = new Set(
    document.sections.flatMap((section) => section.entrySnapshots?.map((entry) => entry.id) ?? []),
  )
  const complete = document.sections.every((section) =>
    section.entryIds.every((id) => pinned.has(id)) &&
    (section.customModuleId === null || section.moduleSnapshot !== undefined))
  if (!complete) {
    throw new Error('这个历史版本来自旧版定稿，未保存条目的内容快照，无法恢复；仍可查看其内容。')
  }
}
