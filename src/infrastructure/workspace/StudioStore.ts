/**
 * @file StudioStore
 * @description Store versioned workspace records in the same transactional database
 * as the resume library. Reject stale writes instead of losing pending reviews.
 */
import type { StudioStore } from '../../domain/workspace/Workspace'
import type { SqlDatabase } from '../persistence/sqlite'

export class SqliteStudioStore implements StudioStore {
  constructor(private readonly db: SqlDatabase) {}
  async read(key: string) {
    const rows = await this.db.select<{ version: number; body: string }>(
      'SELECT version, state_json AS body FROM studio_state WHERE id = $1',
      [key],
    )
    return rows[0] ?? null
  }
  async save(key: string, expected: number, body: string) {
    const result =
      expected === 0
        ? await this.db.execute(
            'INSERT OR IGNORE INTO studio_state (id, version, state_json) VALUES ($1, 1, $2)',
            [key, body],
          )
        : await this.db.execute(
            'UPDATE studio_state SET version = version + 1, state_json = $1 WHERE id = $2 AND version = $3',
            [body, key, expected],
          )
    if (result.rowsAffected !== 1) throw new Error('资料已更新，请重新打开后确认修改。')
  }
}

export class MemoryStudioStore implements StudioStore {
  private readonly rows = new Map<string, { version: number; body: string }>()
  version(key: string) {
    return this.rows.get(key)?.version ?? 0
  }
  async read(key: string) {
    return this.rows.get(key) ?? null
  }
  async save(key: string, expected: number, body: string) {
    if ((this.rows.get(key)?.version ?? 0) !== expected) throw new Error('资料已更新。')
    this.rows.set(key, { version: expected + 1, body })
  }
}
