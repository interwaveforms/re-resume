/**
 * @file EditionStore
 * @description Immutable milestones and successful exports in one workspace.
 * A record owns its source, not a pointer into the bounded undo chain. Metadata
 * reads never fetch file bytes; only the delivery timestamp is mutable.
 */

import type { DateTime } from '../../shared/DateTime'
import type { ResumeId, RevisionId } from '../../shared/branded-id'
import type { ResumeDocumentState } from '../DocumentState'
import type { MaterializedDocument } from '../ResumeSnapshot'
import type { TargetJob } from '../TargetJob'

export type ExportFormat = 'pdf' | 'docx'

export interface EditionSnapshot {
  readonly title: string
  readonly targetJob: TargetJob | null
  readonly sourceRevision: RevisionId
  readonly frozen: boolean
  readonly document: ResumeDocumentState
  readonly materialized: MaterializedDocument
}

interface EditionIdentity {
  readonly id: string
  readonly resumeId: ResumeId
  readonly label: string
  readonly createdAt: DateTime
}

export interface EditionSummary extends EditionIdentity {
  readonly kind: 'version' | ExportFormat
  readonly title: string
  readonly deliveredAt: DateTime | null
}

export type NewEdition = EditionIdentity & { readonly snapshot: EditionSnapshot } & (
  | { readonly kind: 'version'; readonly bytes?: never }
  | { readonly kind: ExportFormat; readonly bytes: Uint8Array }
)

export interface EditionFile {
  readonly kind: ExportFormat
  readonly label: string
  readonly bytes: Uint8Array
}

export interface EditionStore {
  /** Append one event, sharing identical bytes only within this workspace. */
  append(edition: NewEdition): Promise<void>
  list(resumeId?: ResumeId): Promise<readonly EditionSummary[]>
  readSnapshot(id: string, resumeId?: ResumeId): Promise<EditionSnapshot | null>
  readFile(id: string): Promise<EditionFile | null>
  setDelivered(id: string, deliveredAt: DateTime | null): Promise<void>
}
