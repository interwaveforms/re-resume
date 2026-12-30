/**
 * @file SqliteEditionStore
 * @description Append-only resume milestones and export events, partitioned by
 * workspace. File content is addressed by SHA-256 and written in the same
 * transaction as its event. Reading the timeline never transfers file bytes.
 */

import type { EditionFile, EditionSnapshot, EditionStore, EditionSummary, NewEdition } from '../../../domain/resume/ports/EditionStore'
import type { ResumeId } from '../../../domain/shared/branded-id'
import { asResumeId } from '../../../domain/shared/branded-id'
import type { DateTime } from '../../../domain/shared/DateTime'
import { base64ToBytes, toBase64 } from '../../../domain/shared/base64'
import type { SqlDatabase } from '../sqlite'
import { RowMappingError, writeJsonEnvelope } from '../JsonEnvelope'
import type { Row } from '../info/mappers/rowContract'
import { optionalDateTime, requiredDateTime, requiredString } from '../info/mappers/rowContract'
import { parseEditionSnapshot } from './mappers/ResumeRowMapper'

async function sha256(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return Array.from(new Uint8Array(hash), (value) => value.toString(16).padStart(2, '0')).join('')
}

function summary(row: Row): EditionSummary {
  const kind = row.kind
  if (kind !== 'version' && kind !== 'pdf' && kind !== 'docx') {
    throw new RowMappingError('resume_edition.kind', 'unknown edition type', kind)
  }
  return {
    id: requiredString(row, 'id'), resumeId: asResumeId(requiredString(row, 'resume_id')),
    kind, label: requiredString(row, 'label'), title: requiredString(row, 'title'),
    createdAt: requiredDateTime(row, 'created_at'), deliveredAt: optionalDateTime(row, 'delivered_at'),
  }
}

export class SqliteEditionStore implements EditionStore {
  constructor(private readonly db: SqlDatabase, private readonly workspaceId: string) {}

  async append(edition: NewEdition): Promise<void> {
    const { id, resumeId, kind, label, createdAt, bytes } = edition
    const snapshot = writeJsonEnvelope(edition.snapshot)
    const digest = bytes ? await sha256(bytes) : null
    await this.db.transaction(async (tx) => {
      if (bytes && digest) {
        const match = await tx.select('SELECT 1 FROM edition_file WHERE workspace_id = $1 AND digest = $2',
          [this.workspaceId, digest])
        if (!match.length) {
          await tx.execute(
            'INSERT INTO edition_file (workspace_id, digest, data_base64) VALUES ($1, $2, $3)',
            [this.workspaceId, digest, toBase64(bytes)],
          )
        }
      }
      await tx.execute(
        `INSERT INTO resume_edition
          (id, workspace_id, resume_id, kind, label, created_at, snapshot_json, digest)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, this.workspaceId, resumeId, kind, label, createdAt, snapshot, digest],
      )
    })
  }

  async list(resumeId?: ResumeId): Promise<readonly EditionSummary[]> {
    const rows = await this.db.select<Row>(
      `SELECT id, resume_id, kind, label, created_at, delivered_at,
              json_extract(snapshot_json, '$.data.title') AS title
       FROM resume_edition WHERE workspace_id = $1 ${resumeId === undefined ? '' : 'AND resume_id = $2'}
       ORDER BY created_at DESC, rowid DESC`,
      resumeId === undefined ? [this.workspaceId] : [this.workspaceId, resumeId],
    )
    return rows.map(summary)
  }

  async readSnapshot(id: string, resumeId?: ResumeId): Promise<EditionSnapshot | null> {
    const [row] = await this.db.select<Row>(
      `SELECT snapshot_json FROM resume_edition WHERE workspace_id = $1 AND id = $2
       ${resumeId === undefined ? '' : 'AND resume_id = $3'}`,
      resumeId === undefined ? [this.workspaceId, id] : [this.workspaceId, id, resumeId],
    )
    return row ? parseEditionSnapshot(row.snapshot_json) : null
  }

  async readFile(id: string): Promise<EditionFile | null> {
    const [row] = await this.db.select<Row>(
      `SELECT e.kind, e.label, f.digest, f.data_base64 FROM resume_edition e
       JOIN edition_file f ON e.digest = f.digest AND e.workspace_id = f.workspace_id
       WHERE e.workspace_id = $1 AND e.id = $2 AND e.kind IN ('pdf', 'docx')`,
      [this.workspaceId, id],
    )
    if (!row) return null
    const bytes = base64ToBytes(requiredString(row, 'data_base64'))
    if (await sha256(bytes) !== row.digest) {
      throw new RowMappingError('edition_file.digest', 'file checksum mismatch', id)
    }
    return { bytes, label: requiredString(row, 'label'), kind: row.kind === 'pdf' ? 'pdf' : 'docx' }
  }

  async setDelivered(id: string, deliveredAt: DateTime | null): Promise<void> {
    const result = await this.db.execute(
      `UPDATE resume_edition SET delivered_at = $1
       WHERE workspace_id = $2 AND id = $3 AND kind IN ('pdf', 'docx')`,
      [deliveredAt, this.workspaceId, id],
    )
    if (result.rowsAffected === 0) throw new Error('Export not found in this workspace.')
  }
}
