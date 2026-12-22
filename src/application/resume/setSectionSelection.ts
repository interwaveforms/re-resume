/**
 * @file setSectionSelection
 * @description Selects the library entries one resume chapter renders, in the
 * order they render. A chapter that does not exist yet is created at its
 * canonical position; an existing one keeps its identifier, name, visibility
 * and column.
 *
 * Constraints:
 * - Newly selected entries and explicit refreshes resolve against the library;
 *   retained entries keep their captured values even when the order changes.
 * - The change goes through `commitResumeChange`, so it produces one revision.
 */

import type { CustomModuleId, InfoEntryId, ResumeSectionId, ResumeId } from '../../domain/shared/branded-id'
import { asResumeSectionId } from '../../domain/shared/branded-id'
import type { InfoModuleKind } from '../../domain/info/InfoModuleKind'
import type { IdGenerator } from '../../domain/shared/IdGenerator'
import type { Revision } from '../../domain/resume/Revision'
import { sectionKey } from '../../domain/resume/ResumeSection'
import type { ChangeProvenance, ResumeStoreDeps } from './resumeSource'
import { changeMeta, loadResume } from './resumeSource'
import { commitResumeChange } from './commitResumeChange'
import type { SectionSelection, SectionSelectionDeps } from './sectionSelection'
import { selectSection, validateSelection } from './sectionSelection'

export interface SetSectionSelectionInput extends ChangeProvenance {
  readonly resumeId: ResumeId
  readonly moduleKind: InfoModuleKind
  readonly customModuleId?: CustomModuleId | null
  readonly entryIds: readonly InfoEntryId[]
  /** A user-requested replacement of the stored source values, not the overrides. */
  readonly syncFromLibrary?: boolean
}

export interface SetSectionSelectionDeps extends ResumeStoreDeps, SectionSelectionDeps {
  readonly ids: IdGenerator
}

export interface SetSectionSelectionOutput {
  readonly sectionId: ResumeSectionId
  readonly revision: Revision
}

export async function setSectionSelection(
  deps: SetSectionSelectionDeps,
  input: SetSectionSelectionInput,
): Promise<SetSectionSelectionOutput> {
  const resume = await loadResume(deps.resumes, input.resumeId)
  const selection: SectionSelection = {
    moduleKind: input.moduleKind,
    customModuleId: input.customModuleId ?? null,
    entryIds: input.entryIds,
  }
  const key = sectionKey(selection.moduleKind, selection.customModuleId ?? null)
  const existing = resume.document.sections.find(
    (section) => sectionKey(section.moduleKind, section.customModuleId) === key,
  )
  const capture = await validateSelection(deps, selection, input.syncFromLibrary ? undefined : existing)
  const newSectionId = existing === undefined ? asResumeSectionId(deps.ids.next()) : null
  const nextState = selectSection(resume.document, selection, newSectionId, capture)
  const section = nextState.sections.find(
    (candidate) => sectionKey(candidate.moduleKind, candidate.customModuleId) === key,
  )
  if (section === undefined) {
    throw new Error('The selected section is missing from the produced document.')
  }
  const revision = await commitResumeChange(deps, input.resumeId, {
    ...changeMeta(input.syncFromLibrary ? '同步信息库条目' : '选择条目', input),
    next: () => nextState,
  }, resume.currentRevision)
  return { sectionId: section.id, revision }
}
