/**
 * @file scopeLibrary
 * @description Apply profile grants before data reaches a view or language model.
 * Grants allow reading another workspace's entries; every mutation still needs
 * ownership. Hidden rows retain their sort slots in the shared ordering index.
 */
import { spaceOf } from '../../domain/workspace/Workspace'
import type { WorkspaceSession } from './directory'
import type { InfoEntryRepository } from '../../domain/info/ports/InfoEntryRepository'
import type { InfoEntry } from '../../domain/info/InfoEntry'
import type { CustomModuleRepository } from '../../domain/info/ports/CustomModuleRepository'
import type { ChangeLogRepository } from '../../domain/changes/ports/ChangeLogRepository'

function reorder<T extends string>(
  all: readonly T[],
  ordered: readonly T[],
  allowed: (id: T) => boolean,
): T[] {
  const ids = new Set(ordered)
  if (
    ids.size !== ordered.length ||
    [...ids].some((id) => !allowed(id)) ||
    all.filter((id) => ids.has(id)).length !== ordered.length
  ) {
    throw new Error('待排序条目已变更，请重新读取。')
  }
  let index = 0
  return all.map((id) => (ids.has(id) ? ordered[index++]! : id))
}

export function scopeEntries(
  repo: InfoEntryRepository,
  session: WorkspaceSession,
  model = false,
): InfoEntryRepository {
  const visible = (row: InfoEntry) =>
    session.visible(row.id, row.moduleKind) &&
    (!model || (session.space.allowLibrary && !session.snapshot().privateEntries.includes(row.id)))
  const projectAll = (rows: readonly InfoEntry[]) => rows.filter(visible)
  const check = async (id: InfoEntry['id']) => {
    const entry = await repo.findById(id)
    if (!entry || !visible(entry) || (model && entry.moduleKind === 'personal'))
      throw new Error('请在信息库中手动修改这条资料。')
    session.require(entry.id)
  }
  return {
    findById: async (id) => {
      const row = await repo.findById(id)
      return row && visible(row) ? row : null
    },
    listAll: async () => projectAll(await repo.listAll()),
    listByModule: async (kind, custom) => projectAll(await repo.listByModule(kind, custom)),
    countByModule: async (kind, custom) =>
      (await repo.listByModule(kind, custom)).filter(visible).length,
    insert: async (entry, change) => {
      session.require(entry.id)
      const rows = await repo.listByModule(entry.moduleKind, entry.customModuleId)
      const sortOrder = rows.some((x) => x.sortOrder === entry.sortOrder)
        ? rows.reduce((max, x) => Math.max(max, x.sortOrder), 0) + 1
        : entry.sortOrder
      await repo.insert({ ...entry, sortOrder }, change)
    },
    update: async (entry, change) => {
      await check(entry.id)
      await repo.update(entry, change)
    },
    delete: async (id, change) => {
      await check(id)
      await repo.delete(id, change)
    },
    reorder: async (kind, custom, ids, change) => {
      const rows = await repo.listByModule(kind, custom)
      const allowed = new Set(rows.filter(visible).map((x) => x.id))
      for (const id of ids) session.require(id)
      return repo.reorder(
        kind,
        custom,
        reorder(
          rows.map((x) => x.id),
          ids,
          (id) => allowed.has(id),
        ),
        change,
      )
    },
  }
}

export function scopeModules(
  repo: CustomModuleRepository,
  session: WorkspaceSession,
): CustomModuleRepository {
  const visible = (id: string) =>
    session.visible(id, 'custom') ||
    session
      .snapshot()
      .spaces.some(
        (s) =>
          s.id === spaceOf(id) &&
          s.profileId === session.space.profileId &&
          session.space.selected.some((item) => spaceOf(item) === s.id),
      )
  return {
    findById: async (id) => (visible(id) ? repo.findById(id) : null),
    listAll: async () => (await repo.listAll()).filter((row) => visible(row.id)),
    insert: async (module, change, restored) => {
      session.require(module.id)
      const rows = await repo.listAll()
      const sortOrder = rows.some((row) => row.sortOrder === module.sortOrder)
        ? rows.reduce((max, x) => Math.max(max, x.sortOrder), 0) + 1
        : module.sortOrder
      return repo.insert({ ...module, sortOrder }, change, restored)
    },
    update: (module, fields, change) => {
      session.require(module.id)
      return repo.update(module, fields, change)
    },
    delete: (id, rows, change) => repo.delete(session.require(id), rows, change),
    reorder: async (ids, change) =>
      repo.reorder(
        reorder(
          (await repo.listAll()).map((x) => x.id),
          ids,
          visible,
        ),
        change,
      ),
  }
}

export function scopeChanges(
  repo: ChangeLogRepository,
  session: WorkspaceSession,
): ChangeLogRepository {
  return {
    findById: async (id) => (session.owns(id) ? repo.findById(id) : null),
    latestLiveForEntity: async (entity, id) => {
      const change = await repo.latestLiveForEntity(entity, id)
      return change && session.owns(change.id) ? change : null
    },
    listRecent: async (limit) =>
      (await repo.listRecent(1000)).filter((row) => session.owns(row.id)).slice(0, limit),
    append: (change) => {
      session.require(change.id)
      return repo.append(change)
    },
    markUndone: (id, time) => repo.markUndone(session.require(id), time),
  }
}
