/**
 * @file InMemoryEditionStore
 * @description Session-only history for one preview workspace. Snapshots are
 * isolated by value and original files are never exposed as mutable buffers.
 */

import type { EditionFile, EditionSnapshot, EditionStore, EditionSummary, NewEdition } from '../../domain/resume/ports/EditionStore'
import type { ResumeId } from '../../domain/shared/branded-id'
import type { DateTime } from '../../domain/shared/DateTime'

export class InMemoryEditionStore implements EditionStore {
  readonly #history = new Map<string, EditionSummary>()
  readonly #snapshots = new Map<string, string>()
  readonly #files = new Map<string, Uint8Array>()

  async append(edition: NewEdition): Promise<void> {
    const { id, resumeId, kind, label, createdAt, snapshot, bytes } = edition
    if (this.#history.has(id)) throw new Error('Duplicate edition id.')
    const payload = JSON.stringify(snapshot)
    if (bytes) {
      const matching = [...this.#files.values()].find((file) =>
        file.length === bytes.length && file.every((value, index) => value === bytes[index]),
      )
      this.#files.set(id, matching ?? new Uint8Array(bytes))
    }
    this.#history.set(id, { id, resumeId, label, createdAt, kind, title: snapshot.title, deliveredAt: null })
    this.#snapshots.set(id, payload)
  }

  async list(resumeId?: ResumeId): Promise<readonly EditionSummary[]> {
    return [...this.#history.values()].reverse()
      .filter((item) => resumeId === undefined || item.resumeId === resumeId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .map((item) => ({ ...item }))
  }

  async readSnapshot(id: string, resumeId?: ResumeId): Promise<EditionSnapshot | null> {
    if (resumeId !== undefined && this.#history.get(id)?.resumeId !== resumeId) return null
    const json = this.#snapshots.get(id)
    return json === undefined ? null : JSON.parse(json) as EditionSnapshot
  }

  async readFile(id: string): Promise<EditionFile | null> {
    const item = this.#history.get(id)
    const bytes = this.#files.get(id)
    if (!item || item.kind === 'version' || !bytes) return null
    return { kind: item.kind, label: item.label, bytes: bytes.slice() }
  }

  async setDelivered(id: string, deliveredAt: DateTime | null): Promise<void> {
    const item = this.#history.get(id)
    if (!item || item.kind === 'version') throw new Error('Export not found.')
    this.#history.set(id, { ...item, deliveredAt })
  }
}
