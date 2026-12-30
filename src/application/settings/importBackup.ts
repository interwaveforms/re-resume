/**
 * @file importBackup
 * @description Applies a backup document: validate every row, write the
 * attachment bytes, replace all data in one transaction, then delete the
 * credentials of the restored provider rows.
 *
 * Responsibilities:
 * - Refuse a document of another version/schema or with any malformed row
 *   before the database is touched: validation is all-or-nothing
 * - Restore the attachment bytes the document carries
 * - Replace the whole database content in one transaction
 * - Leave no credential behind for a provider row the backup restores: the
 *   document never contains keys, and an old secret under a reused identifier
 *   would otherwise silently become the restored service's key. This includes
 *   legacy, session and protected references for every restored provider id.
 *
 * Constraints:
 * - Nothing is written when validation fails; the current data is untouched.
 * - Attachment files are written before the transaction because the file store
 *   is not transactional. A failed transaction leaves unreferenced files, which
 *   the orphan cleanup removes; a missing row without bytes never occurs.
 */

import type { BackupDocument, BackupImportSummary } from '../../domain/backup/BackupDocument'
import { parseBackupDocument, summarizeBackupDocument } from '../../domain/backup/BackupDocument'
import type { BackupStore } from '../../domain/backup/ports/BackupStore'
import { base64ToBytes } from '../../domain/shared/base64'
import type { FileStore } from '../../domain/conversation/ports/FileStore'
import type { SecretStore } from '../../domain/generation/ports/SecretStore'
import { providerSecretRef } from '../../domain/settings/ProviderConfig'
import { parseDirectory } from '../workspace/directory'

export interface ImportBackupDeps {
  readonly backup: BackupStore
  readonly files: FileStore
  readonly secrets: SecretStore
}

/** Validates the document and restores it; the returned summary names the row counts. */
export async function importBackup(
  deps: ImportBackupDeps,
  raw: unknown,
): Promise<BackupImportSummary> {
  const document: BackupDocument = checkedBackup(raw)
  for (const attachment of document.attachments) {
    const bytes = base64ToBytes(attachment.bytesBase64)
    await deps.files.write(String(attachment.row.storage_name), bytes)
  }
  // Imported references must never select a credential from this installation.
  const storedRefs = await deps.backup.listProviderSecretRefs()
  const sourceRows = document.tables.provider_config ?? []
  const providers = sourceRows.map((row) => ({
    ...row, secret_ref: providerSecretRef(String(row.id), 'session'),
  }))
  for (const row of providers) await deps.secrets.remove(row.secret_ref)
  await deps.backup.replaceAll({ ...document.tables, provider_config: providers })
  const restoredIds = new Set(sourceRows.map((row) => String(row.id)))
  const sourceRefs = new Set(sourceRows.map((row) => String(row.secret_ref)))
  for (const providerId of restoredIds) {
    for (const ref of [
      providerSecretRef(providerId),
      providerSecretRef(providerId, 'session'),
      providerSecretRef(providerId, 'protected'),
    ]) {
      if (sourceRefs.has(ref) || storedRefs.includes(ref)) await deps.secrets.remove(ref)
    }
  }
  return summarizeBackupDocument(document)
}

function checkedBackup(raw: unknown): BackupDocument {
  const backup = parseBackupDocument(raw)
  const row = backup.tables.studio_state?.find((entry) => entry.id === 'directory')
  if (row) parseDirectory(JSON.parse(String(row.state_json)))
  return backup
}

/** Validates without writing, for the confirmation step before a restore. */
export function inspectBackup(raw: unknown): BackupImportSummary {
  return summarizeBackupDocument(checkedBackup(raw))
}
