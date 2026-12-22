/**
 * @file directory
 * @description Versioned directory of local profiles, grants, and source material.
 * A session stays bound to its opening workspace, even during a root replacement.
 */
import { z } from 'zod'
import type { Directory, Space, StudioStore } from '../../domain/workspace/Workspace'
import {
  HOME,
  initialDirectory,
  canShare,
  spaceOf,
  workspaceIds,
} from '../../domain/workspace/Workspace'
import type { IdGenerator } from '../../domain/shared/IdGenerator'

const name = z.string().trim().min(1).max(80)
const identifier = z
  .string()
  .regex(/^[a-zA-Z0-9-]+$/u)
  .max(64)
const preferences = z.string().max(2000)
const strings = z.array(z.string().max(256))
const directorySchema = z.strictObject({
  active: identifier,
  profiles: z.array(z.strictObject({ id: identifier, name, preferences })),
  spaces: z.array(
    z.strictObject({
      id: identifier,
      name,
      profileId: identifier,
      sharing: z.enum(['all', 'selected', 'independent']),
      selected: strings,
      modules: strings,
      future: z.boolean(),
      preferences,
      allowLibrary: z.boolean(),
      remember: z.boolean().optional(),
      rules: z
        .array(
          z.strictObject({
            scope: z.enum(['job', 'resume', 'conversation']),
            id: z.string().max(256),
            text: preferences,
          }),
        )
        .max(500)
        .optional(),
    }),
  ),
  privateEntries: strings,
  materials: z.array(
    z.strictObject({
      id: z.string(),
      title: name,
      body: z.string().max(100000),
      spaceId: identifier,
      created: z.string(),
      facts: z.array(
        z.strictObject({
          id: z.string(),
          text: z.string().min(1).max(2000),
          status: z.enum(['pending', 'confirmed', 'rejected']),
          entry: z.string().nullable(),
        }),
      ),
    }),
  ),
})

export function parseDirectory(raw: unknown): Directory {
  const parsed = directorySchema.parse(raw)
  const profiles = new Set(parsed.profiles.map((p) => p.id))
  const spaces = new Set(parsed.spaces.map((s) => s.id))
  if (
    profiles.size !== parsed.profiles.length ||
    spaces.size !== parsed.spaces.length ||
    !spaces.has(parsed.active) ||
    !parsed.spaces.some((s) => s.id === HOME && s.profileId === HOME) ||
    parsed.spaces.some((s) => !profiles.has(s.profileId)) ||
    parsed.materials.some((m) => !spaces.has(m.spaceId))
  ) {
    throw new Error('身份与工作空间的关联不完整。')
  }
  return parsed
}

export class WorkspaceSession {
  private readonly listeners = new Set<() => void>()
  private tail: Promise<void> = Promise.resolve()
  readonly id: string
  readonly ids: IdGenerator
  constructor(
    readonly store: StudioStore,
    readonly source: IdGenerator,
    private value = initialDirectory(),
    private version = 0,
  ) {
    this.id = value.active
    this.ids = workspaceIds(source, this.id)
  }
  static async load(store: StudioStore, source: IdGenerator) {
    const saved = await store.read('directory')
    return saved === null
      ? new WorkspaceSession(store, source)
      : new WorkspaceSession(store, source, parseDirectory(JSON.parse(saved.body)), saved.version)
  }
  snapshot = (): Directory => this.value
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  get space(): Space {
    return this.value.spaces.find((s) => s.id === this.id) as Space
  }
  get profile() {
    return this.value.profiles.find((p) => p.id === this.space.profileId)!
  }
  owns = (id: string) => spaceOf(id) === this.id
  require<T extends string>(id: T): T {
    if (!this.owns(id)) throw new Error('不能在当前空间操作其他空间的内容。')
    return id
  }
  visible = (id: string, kind: string) => canShare(this.value, this.space, id, kind)
  change(edit: (copy: Directory) => void): Promise<void> {
    const save = async () => {
      if (this.value.active !== this.id) throw new Error('工作空间已切换，请重新打开。')
      const draft = parseDirectory(this.value)
      edit(draft)
      const next = parseDirectory(draft)
      await this.store.save('directory', this.version, JSON.stringify(next))
      this.version += 1
      this.value = next
      this.listeners.forEach((notify) => notify())
    }
    const result = this.tail.then(save, save)
    this.tail = result
    return result
  }
}
