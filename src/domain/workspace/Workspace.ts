/**
 * @file Workspace
 * @description Profile ownership and workspace grants are independent of model consent.
 * Legacy unqualified identifiers remain in the initial workspace. A new row's namespace
 * is fixed at creation and never follows a subsequent switch of the visible workspace.
 */
import type { InfoEntry } from '../info/InfoEntry'
import type { IdGenerator } from '../shared/IdGenerator'

export const HOME = 'home'
export type Sharing = 'all' | 'selected' | 'independent'
export interface Space {
  id: string
  name: string
  profileId: string
  sharing: Sharing
  selected: string[]
  modules: string[]
  future: boolean
  preferences: string
  allowLibrary: boolean
  remember?: boolean
  rules?: { scope: 'job' | 'resume' | 'conversation'; id: string; text: string }[]
}
export interface Profile {
  id: string
  name: string
  preferences: string
}
export interface SourceFact {
  id: string
  text: string
  status: 'pending' | 'confirmed' | 'rejected'
  entry: string | null
}
export interface SourceMaterial {
  id: string
  title: string
  body: string
  spaceId: string
  created: string
  facts: SourceFact[]
}
export interface Directory {
  profiles: Profile[]
  spaces: Space[]
  active: string
  privateEntries: string[]
  materials: SourceMaterial[]
}
export interface StudioStore {
  read(key: string): Promise<{ version: number; body: string } | null>
  save(key: string, expected: number, body: string): Promise<void>
}
export function initialDirectory(): Directory {
  return {
    profiles: [{ id: HOME, name: '我的身份', preferences: '' }],
    spaces: [
      {
        id: HOME,
        profileId: HOME,
        name: '个人求职',
        preferences: '',
        sharing: 'all',
        selected: [],
        modules: [],
        future: true,
        allowLibrary: true,
      },
    ],
    active: HOME,
    privateEntries: [],
    materials: [],
  }
}
export function spaceOf(id: string): string {
  const match = /^ws_([a-z0-9-]+)_/iu.exec(id)
  return match?.[1] ?? HOME
}
export function workspaceIds(source: IdGenerator, space: string): IdGenerator {
  return { next: () => `ws_${space}_${source.next()}` }
}
export function canShare(directory: Directory, current: Space, id: string, kind: string): boolean {
  const owner = spaceOf(id)
  if (owner === current.id) return true
  if (current.sharing === 'independent' || directory.privateEntries.includes(id)) return false
  const source = directory.spaces.find((space) => space.id === owner)
  if (source?.profileId !== current.profileId || source.sharing === 'independent') return false
  if (current.sharing === 'all' || current.selected.includes(id)) return true
  return current.future && current.modules.includes(kind)
}

/** Strip local contact fields before producing model context, never from a saved resume. */
export function forModel(entry: InfoEntry): InfoEntry {
  if (entry.moduleKind !== 'personal') return entry
  return { ...entry, title: '个人资料', fields: { fullName: '候选人' } }
}
