// @vitest-environment node
/**
 * @file editionHistory.test
 * @description Integration coverage for selection snapshots, independent
 * editions, actual saved bytes and workspace scoping using an in-memory SQLite
 * connection. No application files or native dialogs are opened by these tests.
 */

import { strFromU8, unzipSync } from 'fflate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createResume } from '../../../src/application/resume/createResume'
import { createEditionHistory } from '../../../src/application/resume/editionHistory'
import { freezeResume } from '../../../src/application/resume/freezeResume'
import { materializeDocument } from '../../../src/application/resume/materializeDocument'
import { readMaterializedDocument } from '../../../src/application/resume/readMaterializedDocument'
import { materializeInputOf } from '../../../src/application/resume/resumeSource'
import { setSectionSelection } from '../../../src/application/resume/setSectionSelection'
import { undoResumeChange } from '../../../src/application/resume/undoResumeChange'
import { writeSummaryOverride } from '../../../src/application/resume/writeSummaryOverride'
import { createExportService } from '../../../src/bootstrap/wiring/export'
import { asInfoEntryId, asSnapshotId } from '../../../src/domain/shared/branded-id'
import { SqliteEditionStore } from '../../../src/infrastructure/persistence/resume/SqliteEditionStore'
import { SqliteResumeRepository } from '../../../src/infrastructure/persistence/resume/SqliteResumeRepository'
import { InMemoryFileStore } from '../../../src/infrastructure/preview/InMemoryFileStore'
import { InMemoryEditionStore } from '../../../src/infrastructure/preview/InMemoryEditionStore'
import { createMigratedDatabase } from '../../support/nodeSqliteDatabase'
import { FixedBytesPdfExporter, RecordingPdfFileSaver } from '../../support/pdfDoubles'
import { aDocument, aSummaryOverride, attachmentStore, referenceDeps, TestResumeStore } from '../../support/resumeFixtures'

const skill = asInfoEntryId('preview-skill-1')
const node = asInfoEntryId('preview-skill-2')
const closers: (() => void)[] = []
afterEach(() => {
  for (const close of closers.splice(0)) close()
})

async function setup() {
  const db = createMigratedDatabase()
  closers.push(() => db.close())
  const store = new TestResumeStore()
  const { ids, clock } = store
  const editions = new SqliteEditionStore(db, 'primary')
  const deps = {
    ...referenceDeps(store),
    resumes: new SqliteResumeRepository(db, clock, ids, 2),
    ids, clock, editions, exporter: new FixedBytesPdfExporter(), saver: new RecordingPdfFileSaver(),
    attachments: attachmentStore(), fileStore: new InMemoryFileStore(),
  }
  const { resumeId, revisionId } = await createResume(deps, {
    title: '软件工程师', initialSelection: [{ moduleKind: 'skill', entryIds: [skill] }],
  })
  const text = async (id = resumeId) => {
    const view = await readMaterializedDocument(deps, { resumeId: id })
    return view.blocks.flatMap((block) => block.paragraphs.map((item) => item.text)).join('\n')
  }
  const history = createEditionHistory(deps, editions)
  return { db, deps, resumeId, revisionId, history, text }
}

describe('resume editions', () => {
  it('pins initial selections through library edits and reordering until explicit sync, which is undoable', async () => {
    const { deps, text, resumeId } = await setup()
    const entry = await deps.entries.findById(skill)
    if (!entry) throw new Error('Missing test skill.')
    deps.library.entries.seed([{ ...entry, title: 'C++', fields: { name: 'C++' } }])
    expect(await text()).toContain('TypeScript')
    const preview = await createExportService(deps).preparePdfExport({ resumeId })
    expect(preview.warnings).toContain('source-updated')
    const selection = { resumeId, moduleKind: 'skill' as const, entryIds: [node, skill] }
    await setSectionSelection(deps, selection)
    expect(await text()).toContain('Node.js')
    expect(await text()).not.toContain('C++')
    await setSectionSelection(deps, { ...selection, syncFromLibrary: true })
    expect(await text()).toContain('C++')
    await undoResumeChange(deps, resumeId)
    expect(await text()).toContain('TypeScript')
  })

  it('round-trips custom module definitions and renders a captured chapter without a library read', async () => {
    const { deps, text, resumeId } = await setup()
    const [module] = await deps.customModules.listAll()
    if (!module) throw new Error('Missing test module.')
    await setSectionSelection(deps, {
      resumeId, moduleKind: 'custom', customModuleId: module.id,
      entryIds: [asInfoEntryId('preview-certificate-1')],
    })
    const before = await text()
    expect(before).toContain(module.name)
    deps.library.customModules.seed([{ ...module, name: '新模块名' }])
    vi.spyOn(deps.entries, 'listAll').mockRejectedValue(new Error('Unavailable library'))
    vi.spyOn(deps.customModules, 'listAll').mockRejectedValue(new Error('Unavailable modules'))
    expect(await text()).toEqual(before)
  })

  it('keeps a milestone across trimming, rejects stale or foreign restores and appends a reversible revision', async () => {
    const { deps, history, text, resumeId, revisionId } = await setup()
    await history.saveVersion(resumeId, '初版')
    const [version] = await history.list(resumeId)
    if (!version) throw new Error('Version not saved.')
    expect(await deps.resumes.listRevisions(resumeId)).toHaveLength(1)
    await writeSummaryOverride(deps, { resumeId, text: '中间版本' })
    const latest = await writeSummaryOverride(deps, { resumeId, text: '最终版本' })
    expect(await deps.resumes.readRevision(revisionId)).toBeNull()
    await expect(history.restoreRevision(version.id, resumeId, revisionId)).rejects.toMatchObject({ code: 'revisionMismatch' })
    const copy = await history.restoreDraft(version.id)
    await expect(history.restoreRevision(version.id, copy.resumeId, copy.revisionId)).rejects.toThrow()
    await history.restoreRevision(version.id, resumeId, latest.revision.id)
    expect(await text()).not.toContain('最终版本')
    await undoResumeChange(deps, resumeId)
    expect(await text()).toContain('最终版本')
    expect(await history.list()).toEqual([version])
  })

  it('keeps a final edition after deleting the source and only derives mutable drafts', async () => {
    const { deps, history, text, resumeId, revisionId } = await setup()
    await freezeResume(deps, resumeId)
    const [edition] = await history.list(resumeId)
    if (!edition) throw new Error('Final edition not saved.')
    expect((await history.read(edition.id)).frozen).toBe(true)
    await expect(history.restoreRevision(edition.id, resumeId, revisionId)).rejects.toMatchObject({ code: 'resumeFrozen' })
    await deps.resumes.delete(resumeId)
    const restored = await history.restoreDraft(edition.id)
    expect((await deps.resumes.findById(restored.resumeId))?.status).toBe('draft')
    expect(await text(restored.resumeId)).toContain('TypeScript')
  })

  it('refuses to restore a legacy frozen snapshot that has no captured entry values', async () => {
    const { deps, history, text, resumeId } = await setup()
    const before = await text()
    const resume = await deps.resumes.findById(resumeId)
    if (!resume) throw new Error('Missing fixture resume.')
    const first = await materializeInputOf(deps, resume)
    const legacyState = {
      ...first.resume.document,
      sections: first.resume.document.sections.map((section) => {
        const {
          entrySnapshots: _entrySnapshots,
          moduleSnapshot: _moduleSnapshot,
          ...legacy
        } = section
        return legacy
      }),
    }
    await deps.resumes.appendSnapshot({
      id: asSnapshotId(deps.ids.next()),
      resumeId,
      seq: 1,
      frozenState: legacyState,
      materialized: materializeDocument(first),
      createdAt: deps.clock.now(),
    }, resume.currentRevision)
    await history.saveVersion(resumeId, '旧定稿')
    const version = (await history.list(resumeId)).find((row) => row.label === '旧定稿')
    if (!version) throw new Error('Missing legacy version.')
    const archived = await history.read(version.id)
    expect(archived.materialized.blocks.length).toBeGreaterThan(0)
    await expect(history.restoreDraft(version.id)).rejects.toThrow(/旧版定稿/u)
    expect(await text()).toBe(before)
  })

  it('archives each successful event, shares identical PDF bytes and never re-renders a retrieved original', async () => {
    const { db, deps, history, resumeId } = await setup()
    const service = createExportService(deps)
    const result = await service.exportPdf({ resumeId })
    expect(result.archiveFailed).toBeUndefined()
    await service.exportPdf({ resumeId })
    const rows = await history.list()
    expect(rows).toHaveLength(2)
    expect(await db.select('SELECT digest FROM edition_file')).toHaveLength(1)
    const [edition] = rows
    if (!edition) throw new Error('Missing export event.')
    expect(edition.label).toBe('resume.pdf')
    await history.setDelivered(edition.id, true)
    expect((await history.list())[0]?.deliveredAt).toBeTruthy()
    expect((await history.list())[1]?.deliveredAt).toBeNull()
    const other = new SqliteEditionStore(db, 'secondary')
    expect(await other.list()).toEqual([])
    expect(await other.readSnapshot(edition.id)).toBeNull()
    expect(await other.readFile(edition.id)).toBeNull()
    await expect(other.setDelivered(edition.id, null)).rejects.toThrow()
    await deps.resumes.delete(resumeId)
    await service.retrieveOriginal?.(edition.id)
    expect(deps.exporter.inputs).toHaveLength(2)
    expect(deps.saver.calls[2]?.bytes).toEqual(result.bytes)
    expect(await history.list()).toHaveLength(2)
    db.execScript("UPDATE edition_file SET data_base64 = 'AA=='")
    await expect(deps.editions.readFile(edition.id)).rejects.toThrow(/checksum/)
  })

  it('retains the state used by the renderer if the draft changes while the save dialog is open', async () => {
    const { deps, history, resumeId, revisionId, text } = await setup()
    vi.spyOn(deps.saver, 'save').mockImplementationOnce(async () => {
      await writeSummaryOverride(deps, { resumeId, text: '对话框打开后才新增的文案' })
      return 'resume.pdf'
    })
    await createExportService(deps).exportPdf({ resumeId })
    const [row] = await history.list()
    if (!row) throw new Error('Missing export event.')
    const snapshot = await history.read(row.id)
    expect(snapshot.sourceRevision).toBe(revisionId)
    expect(snapshot.materialized.blocks).toEqual(deps.exporter.inputs[0]?.blocks)
    expect(snapshot.document.overrides).toEqual([])
    expect(await text()).toContain('对话框打开后才新增的文案')
  })

  it('does not archive cancelled or failed writes and reports archive failure after a confirmed save', async () => {
    const { deps, history, resumeId } = await setup()
    const service = createExportService(deps)
    vi.spyOn(deps.saver, 'save').mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('write failed'))
    expect((await service.exportPdf({ resumeId })).savedPath).toBeNull()
    await expect(service.exportPdf({ resumeId })).rejects.toThrow(/write failed/)
    vi.spyOn(deps.editions, 'append').mockRejectedValueOnce(new Error('storage full'))
    const result = await service.exportPdf({ resumeId })
    expect(result.savedPath).toBeTruthy()
    expect(result.archiveFailed).toBe(true)
    expect(await history.list()).toEqual([])
  })

  it('stores reviewed DOCX paragraphs as escaped editable OOXML, without persisting them to the draft', async () => {
    const { deps, text, resumeId } = await setup()
    const editions = new InMemoryEditionStore()
    const service = createExportService({ ...deps, editions, saver: new RecordingPdfFileSaver('草稿.docx') })
    if (!service.exportDocx) throw new Error('Missing DOCX exporter.')
    const document = aDocument({ overrides: [aSummaryOverride('研发 & 设计 <待确认>')] })
    const result = await service.exportDocx({ resumeId, document })
    expect(result.suggestedFileName).toMatch(/\.docx$/u)
    const files = unzipSync(result.bytes)
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['_rels/.rels', '[Content_Types].xml', 'word/document.xml']))
    const xml = strFromU8(files['word/document.xml'] ?? new Uint8Array())
    expect(xml).toContain('研发 &amp; 设计 &lt;待确认&gt;')
    expect(xml).toContain('<w:sectPr>')
    expect(deps.exporter.inputs).toHaveLength(0)
    expect(await text()).not.toContain('待确认')
    const [row] = await editions.list()
    if (!row) throw new Error('Missing DOCX event.')
    expect(row.kind).toBe('docx')
    expect((await editions.readSnapshot(row.id))?.document.overrides).toEqual(document.overrides)
    expect((await editions.readFile(row.id))?.bytes).toEqual(result.bytes)
  })
})
