/**
 * @file exportPdf
 * @description Prepare the canvas content once per export, render a PDF or an
 * editable Word document and send the resulting bytes to the cancellable saver.
 * Only a confirmed write creates an archive event. The event uses the exact
 * representation rendered before the dialog, never a second read of the draft.
 * Reclaiming an original bypasses rendering and does not add an export event.
 */

import type { AttachmentRepository } from '../../domain/conversation/ports/AttachmentRepository'
import type { FileStore } from '../../domain/conversation/ports/FileStore'
import type { ResumeDocumentState } from '../../domain/resume/DocumentState'
import { validateResumeDocument } from '../../domain/resume/DocumentState'
import type { LayoutBlock } from '../../domain/resume/Layout'
import type { OverflowReport } from '../../domain/resume/PageLayout'
import { assertFrozenHasSnapshot } from '../../domain/resume/Resume'
import type { EditionSnapshot, EditionStore, ExportFormat } from '../../domain/resume/ports/EditionStore'
import type { PdfFileSaver } from '../../domain/resume/ports/PdfFileSaver'
import type { PdfExportInput, ResumePdfExporter } from '../../domain/resume/ports/ResumePdfExporter'
import { toBase64 } from '../../domain/shared/base64'
import type { AttachmentId, ResumeId } from '../../domain/shared/branded-id'
import type { IdGenerator } from '../../domain/shared/IdGenerator'
import type { Clock } from '../../domain/shared/Clock'
import { DomainError } from '../../domain/shared/DomainError'
import { editionSnapshotOf } from '../resume/editionHistory'
import { HEADER_BLOCK_ID } from '../resume/materializeDocument'
import type { ResumeContentDeps } from '../resume/resumeSource'
import { loadMaterializedResume, loadResume } from '../resume/resumeSource'
import { suggestedPdfFileName } from './suggestedPdfFileName'

export type PdfExportWarning =
  | 'missing-reference'
  | 'text-overflow'
  | 'draft-exported'
  | 'source-updated'
  | 'missing-image'

export interface PdfExportPlan {
  readonly suggestedFileName: string
  readonly pageCount: number
  readonly overflows: readonly OverflowReport[]
  readonly warnings: readonly PdfExportWarning[]
  /** The source is a finalized document, not a live draft. */
  readonly frozen: boolean
}

export interface PdfExportDeps extends ResumeContentDeps {
  readonly exporter: ResumePdfExporter
  readonly saver: PdfFileSaver
  readonly attachments: AttachmentRepository
  readonly fileStore: FileStore
  readonly editions?: EditionStore
  readonly ids?: IdGenerator
  readonly clock?: Clock
}

export interface PreparePdfExportInput {
  readonly resumeId: ResumeId
  /** A reviewed copy is exported without modifying the source document. */
  readonly document?: ResumeDocumentState | null
}

export type ExportPdfInput = PreparePdfExportInput

export interface ExportPdfOutput extends PdfExportPlan {
  readonly bytes: Uint8Array
  readonly savedPath: string | null
  /** The external file exists even if writing the local archive failed. */
  readonly archiveFailed?: boolean
}

interface PreparedExport {
  readonly snapshot: EditionSnapshot
  readonly render: PdfExportInput
  readonly plan: PdfExportPlan
}

type Renderer = (input: PdfExportInput) => Promise<Uint8Array>

export async function preparePdfExport(
  deps: PdfExportDeps,
  input: PreparePdfExportInput,
): Promise<PdfExportPlan> {
  return (await prepare(deps, input)).plan
}

export function exportPdf(deps: PdfExportDeps, input: ExportPdfInput): Promise<ExportPdfOutput> {
  return saveExport(deps, input, 'pdf', (render) => deps.exporter.render(render))
}

export function exportDocx(
  deps: PdfExportDeps,
  input: ExportPdfInput,
  render: Renderer,
): Promise<ExportPdfOutput> {
  return saveExport(deps, input, 'docx', render)
}

async function saveExport(
  deps: PdfExportDeps,
  input: ExportPdfInput,
  format: ExportFormat,
  render: Renderer,
): Promise<ExportPdfOutput> {
  const { editions, ids, clock } = deps
  const prepared = await prepare(deps, input)
  const bytes = await render(prepared.render)
  const suggestedFileName = prepared.plan.suggestedFileName.replace(/\.pdf$/iu, `.${format}`)
  const savedPath = await deps.saver.save(bytes, suggestedFileName, format)
  const result = { ...prepared.plan, suggestedFileName, bytes, savedPath }
  if (savedPath === null || !editions) return result
  if (!ids || !clock) return { ...result, archiveFailed: true }
  try {
    // Preserve a custom file name but not a machine-specific destination path.
    const label = savedPath.split(/[/\\]/u).pop() || suggestedFileName
    await editions.append({
      id: ids.next(), resumeId: input.resumeId, label, kind: format,
      createdAt: clock.now(), snapshot: prepared.snapshot, bytes,
    })
  } catch {
    return { ...result, archiveFailed: true }
  }
  return result
}

export async function retrieveOriginal(deps: PdfExportDeps, id: string): Promise<string | null> {
  const file = await deps.editions?.readFile(id)
  if (!file) throw new Error('未找到此版本的导出原件。')
  return deps.saver.save(file.bytes, file.label, file.kind)
}

async function prepare(deps: PdfExportDeps, input: PreparePdfExportInput): Promise<PreparedExport> {
  const resume = await loadResume(deps.resumes, input.resumeId)
  assertFrozenHasSnapshot(resume)
  if (input.document && resume.status === 'frozen') {
    throw new DomainError('resumeFrozen', 'A reviewed draft cannot replace a frozen snapshot.', {
      entity: 'resume', id: resume.id, blockers: [],
    })
  }
  if (input.document) validateResumeDocument(input.document)
  const source = input.document
    ? { ...resume, status: 'draft' as const, document: input.document } : resume
  const loaded = await loadMaterializedResume(deps, source)
  const { blocks, missingReferences, warnings: notices } = loaded.document
  if (!blocks.length) {
    throw new DomainError('emptyResume', 'The resume has nothing to render.', {
      entity: 'resume', id: resume.id, blockers: [],
    })
  }
  const images = await loadImages(deps, blocks)
  const warnings: PdfExportWarning[] = []
  if (missingReferences.length > 0) warnings.push('missing-reference')
  if (loaded.layout.overflows.length > 0) warnings.push('text-overflow')
  if (notices.includes('image-missing') || blocks.some((block) =>
    block.image !== null && !images.has(block.image.attachmentId))) warnings.push('missing-image')
  const pinned = loaded.input.resume.document.sections.flatMap((s) => s.visible ? s.entrySnapshots ?? [] : [])
  if (pinned.length) {
    // Unavailable source rows should warn, not prevent recovery of an independent snapshot.
    const library = await deps.entries.listAll().catch(() => [])
    const live = new Map(library.map((entry) => [entry.id, entry]))
    if (pinned.some((entry) => {
      const row = live.get(entry.id)
      return !row || row.title !== entry.title || Object.keys({ ...entry.fields, ...row.fields }).some((field) => row.fields[field] !== entry.fields[field])
    })) warnings.push('source-updated')
  }
  if (resume.status === 'draft') warnings.push('draft-exported')
  const headerName = headerNameOf(blocks)
  const document = loaded.input.resume.document
  return {
    snapshot: editionSnapshotOf(resume, loaded),
    render: {
      blocks, page: document.pageSetup, laidOut: loaded.layout,
      appearance: document.appearance, template: loaded.input.template, headerName, images,
    },
    plan: {
      suggestedFileName: suggestedPdfFileName(resume, headerName),
      pageCount: Math.max(1, loaded.layout.pages.length),
      overflows: loaded.layout.overflows,
      warnings,
      frozen: resume.status === 'frozen',
    },
  }
}

/** Missing image files produce one warning and a placeholder, not a failed export. */
async function loadImages(
  deps: PdfExportDeps,
  blocks: readonly LayoutBlock[],
): Promise<ReadonlyMap<string, string>> {
  const attachmentIds = new Set<AttachmentId>()
  for (const block of blocks) {
    if (block.image !== null) attachmentIds.add(block.image.attachmentId)
  }
  const images = new Map<string, string>()
  await Promise.all(
    [...attachmentIds].map(async (attachmentId) => {
      try {
        const attachment = await deps.attachments.findById(attachmentId)
        if (attachment === null || attachment.kind !== 'image') return
        const bytes = await deps.fileStore.read(attachment.storageName)
        images.set(attachmentId, `data:${attachment.mimeType};base64,${toBase64(bytes)}`)
      } catch {
        // The caller detects an absent key and reports the missing image.
        return
      }
    }),
  )
  return images
}

/** A missing personal entry has a freeText placeholder, not a printable name. */
function headerNameOf(blocks: readonly LayoutBlock[]): string | null {
  const header = blocks.find((block) => block.id === HEADER_BLOCK_ID)
  if (header === undefined || header.role !== 'entry') return null
  const name = header.paragraphs[0]?.text.trim() ?? ''
  return name === '' ? null : name
}
