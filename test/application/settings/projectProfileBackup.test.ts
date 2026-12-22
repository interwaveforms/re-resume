/** @file projectProfileBackup.test In-memory profile isolation and archive boundaries. */
import { describe, expect, it } from 'vitest'
import { exportBackup } from '../../../src/application/settings/exportBackup'
import { inspectBackup } from '../../../src/application/settings/importBackup'
import { projectProfileBackup } from '../../../src/application/settings/projectProfileBackup'
import { initialDirectory } from '../../../src/domain/workspace/Workspace'
import type { Directory } from '../../../src/domain/workspace/Workspace'
import { backupDocument, InMemoryBackupStore, tablesWithRows, TEST_TIMESTAMP, TestFileStore } from '../../support/backupFixtures'

const current = { id: 'a', profileId: 'person' }
const home = { id: 'home', profileId: 'home' }
const envelope = (data: unknown) => JSON.stringify({ v: 1, data })
const studioRow = (id: string, value: unknown) => ({ id, version: 3, state_json: JSON.stringify(value) })
const photo = (id: string) => ({
  id, kind: 'image', mime_type: 'image/png', byte_size: 1, storage_name: `${id}.png`,
  width: 1, height: 1, sha256: 'a'.repeat(64), created_at: TEST_TIMESTAMP,
})

function directory(): Directory {
  const value = initialDirectory()
  value.profiles.push({ id: 'person', name: '示例身份', preferences: '' })
  const main = {
    ...value.spaces[0]!, ...current, name: '主空间',
    selected: ['ws_b_entry', 'legacy', 'ws_hidden_entry'], modules: ['project', 'hidden'],
  }
  value.spaces.push(main, { ...main, name: '独立空间', id: 'b', sharing: 'independent' })
  value.privateEntries = ['ws_a_entry', 'legacy', 'ws_hidden_entry']
  value.active = 'a'
  const source = {
    id: 'ws_a_source', spaceId: 'a', title: '素材', body: '原文', created: TEST_TIMESTAMP,
    facts: [{ id: 'ws_a_fact', text: '事实', status: 'confirmed' as const, entry: 'legacy' }],
  }
  value.materials.push(source, { ...source, spaceId: 'home', id: 'legacy', body: 'hidden' })
  return value
}

const state = () => studioRow('directory', directory())
const resume = { id: 'ws_a_resume', current_revision_id: 'ws_a_rev', target_job_json: null }
const edition = {
  workspace_id: 'a', id: 'ws_a_edition', resume_id: 'ws_a_deleted', digest: 'digest',
  snapshot_json: envelope({ sourceRevision: 'ws_a_revision', materialized: { blocks: [{ id: 'entry:ws_b_entry' }] } }),
}

describe('projectProfileBackup', () => {
  it('separates a profile from the unchanged full backup and includes only linked, owned bytes', async () => {
    const photos = ['ws_a_img', 'ws_b_img', 'legacy', 'ws_a_unused'].map(photo)
    const files = new TestFileStore()
    photos.forEach((row, i) => files.files.set(row.storage_name, new Uint8Array([i + 1])))
    const backup = new InMemoryBackupStore(tablesWithRows({
      studio_state: [state(), studioRow('ws_a_settings', { service: 'hidden' })],
      provider_config: [{
        id: 'ws_a_provider', name: 'hidden', kind: 'openai-compatible', base_url: 'https://hidden.invalid',
        model_id: 'hidden', secret_ref: 'provider:hidden', is_active: 1, supports_images: null,
        created_at: TEST_TIMESTAMP, updated_at: TEST_TIMESTAMP,
      }],
      conversation: [{
        id: 'ws_a_chat', title: '会话', provider_id: 'ws_a_provider', model_id: 'hidden',
        pinned: 0, active_resume_id: 'legacy', summary: null, summary_through_seq: null,
        created_at: TEST_TIMESTAMP, updated_at: TEST_TIMESTAMP,
      }],
      message: [{
        id: 'ws_a_msg', conversation_id: 'ws_a_chat', seq: 1, kind: 'user', status: 'complete',
        markdown: '正文', tool_json: null, run_id: null, error_text: 'hidden',
        created_at: TEST_TIMESTAMP, updated_at: TEST_TIMESTAMP,
      }],
      message_attachment: [
        { message_id: 'ws_a_msg', attachment_id: 'ws_a_img', position: 0 },
        { message_id: 'ws_a_msg', attachment_id: 'legacy', position: 1 },
      ],
      attachment: photos,
      job_posting: [{
        id: 'ws_b_job', raw_text: '岗位', source: 'manual', image_attachment_ids: envelope(['ws_b_img', 'legacy']),
        conversation_id: null, resume_id: null, parsed_json: null, parsed_by_run_id: null,
        parsed_at: null, created_at: TEST_TIMESTAMP,
      }],
    }))
    const full = await exportBackup({ backup, files, clock: { now: () => TEST_TIMESTAMP } })
    const original = JSON.stringify(full)
    const archive = projectProfileBackup(full, current)
    expect(archive.app).toBe('re-resume-profile')
    expect(archive.profileId).toBe('person')
    expect(archive.tables).not.toHaveProperty('app_settings')
    expect(archive.tables).not.toHaveProperty('provider_config')
    expect(archive.tables.message?.[0]?.markdown).toBe('正文')
    expect(archive.tables.message_attachment).toHaveLength(1)
    expect(archive.tables.attachment).toEqual(photos.slice(0, 2))
    expect(archive.attachments.map((a) => a.bytesBase64)).toEqual(['AQ==', 'Ag=='])
    expect(JSON.stringify(archive)).not.toMatch(/hidden|legacy|provider|unused/u)
    expect(() => inspectBackup(archive)).toThrow(/app/u)
    expect(JSON.stringify(full)).toBe(original)
    expect(inspectBackup(full).attachments).toBe(4)
    expect(backup.calls).toEqual(['dumpTables'])
  })

  it('uses all spaces in one profile, filters both ends of relations and whitelists review keys', () => {
    const review = { base: {}, draft: { title: '建议' }, run: 'ws_a_run', extra: 'hidden' }
    const source = backupDocument(tablesWithRows({
      studio_state: [state(), studioRow('review:ws_a_resume', review), studioRow('review:legacy', review),
        studioRow('review:ws_a_deleted', review), studioRow('ws_a_settings', { token: 'hidden' })],
      app_settings: [{ id: 'default', settings_json: 'hidden' }],
      info_entry: ['ws_a_entry', 'ws_b_entry', 'legacy', 'ws_hidden_entry'].map((id) => ({ id, custom_module_id: null })),
      conversation: [{ id: 'ws_a_chat' }, { id: 'legacy' }],
      message: [{ id: 'ws_a_msg', conversation_id: 'ws_a_chat' }, { id: 'ws_a_bad', conversation_id: 'legacy' }],
      message_context: [
        { message_id: 'ws_a_msg', kind: 'entry', ref_id: 'ws_b_entry' },
        { message_id: 'ws_a_bad', kind: 'entry', ref_id: 'ws_b_entry' },
        { message_id: 'ws_a_msg', kind: 'resume', ref_id: 'legacy' },
      ],
      agent_run: [{ id: 'ws_a_run', conversation_id: 'ws_a_chat', error_text: 'hidden' }],
      change_record: [{ id: 'ws_a_change', entity_id: 'ws_b_entry', before_json: 'hidden' }],
      tool_invocation: [{ id: 'ws_a_tool', run_id: 'ws_a_run', message_id: 'ws_a_msg', args_json: 'hidden',
        result_summary_json: 'hidden', change_ids_json: envelope(['ws_a_change', 'legacy']) }],
      resume: [resume],
      resume_revision: [{ id: 'ws_a_rev', resume_id: resume.id, state_json: envelope({ entryIds: ['ws_b_entry'] }) },
        { id: 'ws_a_bad', resume_id: 'legacy', state_json: 'hidden' }],
      resume_snapshot: [{ id: 'ws_a_snap', resume_id: resume.id, frozen_state_json: '{}', materialized_json: '{}' }],
    }))
    const archive = projectProfileBackup(source, current)
    expect(JSON.stringify(archive)).not.toMatch(/hidden|legacy|ws_a_bad|ws_a_deleted/u)
    const { tables } = archive
    expect(tables.studio_state?.map((r) => r.id)).toEqual(['directory', 'review:ws_a_resume'])
    const profile = JSON.parse(String(tables.studio_state?.[0]?.state_json)) as Directory
    expect(profile.profiles.map((p) => p.id)).toEqual(['person'])
    expect(profile.spaces.map((s) => s.id)).toEqual(['a', 'b'])
    expect(profile.spaces[0]?.selected).toEqual(['ws_b_entry'])
    expect(profile.privateEntries).toEqual(['ws_a_entry'])
    expect(profile.materials[0]?.facts[0]?.entry).toBeNull()
    expect(tables.message_context).toHaveLength(1)
    expect(tables.resume_revision).toHaveLength(1)
    expect(tables.resume_snapshot).toHaveLength(1)
    expect(tables.tool_invocation?.[0]?.change_ids_json).toBe(envelope(['ws_a_change']))
  })

  it('preserves standalone editions and only files reached by the workspace/digest pair', () => {
    const linked = { workspace_id: 'a', digest: 'digest', data_base64: 'AQ==' }
    const source = backupDocument(tablesWithRows({
      studio_state: [state()],
      resume_edition: [edition, { ...edition, id: 'ws_a_wrong', workspace_id: 'home' },
        { ...edition, id: 'ws_a_foreign', resume_id: 'legacy' }],
      edition_file: [linked, { ...linked, workspace_id: 'home' }, { ...linked, digest: 'unused' }],
    }))
    const { tables } = projectProfileBackup(source, current)
    expect(tables.resume_edition).toEqual([edition])
    expect(tables.edition_file).toEqual([linked])
    expect(() => projectProfileBackup(backupDocument({ ...source.tables, edition_file: [] }), current)).toThrow(/文件不完整/u)
  })

  it('rejects a foreign entry snapshot rather than exporting its embedded personal data', () => {
    const snapshot = envelope({ sections: [{ entrySnapshots: [{ id: 'legacy', title: 'hidden' }] }] })
    const source = backupDocument(tablesWithRows({
      studio_state: [state()], resume: [resume],
      resume_revision: [{ id: 'ws_a_rev', resume_id: resume.id, state_json: snapshot }],
    }))
    expect(() => projectProfileBackup(source, current)).toThrow(/跨身份/u)
  })

  it('allows unqualified identifiers only in home and refuses mismatched or stale sessions', () => {
    const source = backupDocument(tablesWithRows({ custom_module: [{ id: 'legacy' }, { id: 'ws_a_other' }] }))
    expect(projectProfileBackup(source, home).tables.custom_module).toEqual([{ id: 'legacy' }])
    expect(() => projectProfileBackup(source, current)).toThrow(/已变更/u)
    const changed = backupDocument(tablesWithRows({ studio_state: [state()] }))
    expect(() => projectProfileBackup(changed, home)).toThrow(/已变更/u)
    expect(() => projectProfileBackup(changed, { id: 'a', profileId: 'home' })).toThrow(/已变更/u)
  })
})
