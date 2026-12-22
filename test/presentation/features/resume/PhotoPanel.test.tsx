/**
 * @file PhotoPanel.test
 * @description Real in-memory attachment storage, canvas writes and undo with
 * browser-only image codecs substituted for jsdom. No model or remote storage.
 */

import { webcrypto } from 'node:crypto'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPreviewRoot } from '../../../../src/bootstrap/previewRoot'
import { asCanvasBlockId } from '../../../../src/domain/shared/branded-id'
import { PREVIEW_CLASSIC_RESUME_ID, PREVIEW_TWO_COLUMN_RESUME_ID } from '../../../../src/infrastructure/preview/fixtures.resume'
import { PhotoPanel } from '../../../../src/presentation/features/resume/PhotoPanel'
import { useResumeStore } from '../../../../src/presentation/features/resume/resumeStore'

const studio = useResumeStore.getState
const box = { x: 200, y: 200, width: 60, height: 80 }
const images = () => studio().resume?.document.canvas.freeBlocks.filter((block) => block.kind === 'image') ?? []

async function openStudio() {
  const root = createPreviewRoot()
  const ingest = vi.spyOn(root.conversation, 'ingestAttachment')
  const read = vi.spyOn(root.conversation, 'readAttachmentBytes')
  const turn = vi.spyOn(root.conversation, 'runTurn')
  studio().attach({ resume: root.resume, info: root.info, attachments: root.conversation })
  await studio().select(PREVIEW_CLASSIC_RESUME_ID)
  return { root, ingest, read, turn }
}

function stubBrowserCodecs() {
  const urls = new Set<string>()
  let serial = 0
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL() {
      const url = `blob:local-${++serial}`
      urls.add(url)
      return url
    }
    static override revokeObjectURL(url: string) {
      urls.delete(url)
    }
  })
  vi.stubGlobal('Image', class {
    naturalWidth = 1200
    naturalHeight = 600
    src = ''
    async decode() {
      if (!urls.has(this.src)) throw new Error('Invalid object URL')
    }
  })
  const context = { drawImage: vi.fn(), fillRect: vi.fn() }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback, type) {
    callback(new Blob([`${this.width}x${this.height}`], { type }))
  })
  return { urls, context }
}

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto)
})

afterEach(() => {
  cleanup()
  studio().detach()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('photo inspector', () => {
  it('previews and cancels locally, commits the normalized file once, and releases shared image URLs', async () => {
    const { ingest, read, turn } = await openStudio()
    const { urls, context } = stubBrowserCodecs()
    const view = render(<PhotoPanel />)
    const pick = (name: string) => {
      fireEvent.click(screen.getByRole('button', { name }))
      const file = new File(['local'], 'photo.webp', { type: 'image/webp' })
      fireEvent.change(screen.getByLabelText('选择本地图片'), { target: { files: [file] } })
    }
    pick('添加证件照')
    await screen.findByAltText('图片预览')
    expect(ingest).not.toHaveBeenCalled()
    expect(images()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(urls.size).toBe(0))
    pick('添加二维码')
    await screen.findByAltText('图片预览')
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 1080, 1080)
    fireEvent.change(screen.getByLabelText('图片宽度'), { target: { value: '80' } })
    fireEvent.click(screen.getByRole('button', { name: '插入图片' }))
    await screen.findByRole('button', { name: '替换' })
    await screen.findByAltText('图片预览')
    expect(images()[0]).toMatchObject({ width: 80, height: 80, pageIndex: 0 })
    expect(ingest).toHaveBeenCalledOnce()
    const stored = ingest.mock.calls[0]![0]
    expect(stored).toMatchObject({ kind: 'image', mimeType: 'image/png' })
    expect(new TextDecoder().decode(stored.bytes)).toBe('1080x1080')
    expect(read).toHaveBeenCalledTimes(1)
    expect(turn).not.toHaveBeenCalled()
    expect(urls.size).toBe(1)
    view.unmount()
    await waitFor(() => expect(urls.size).toBe(0))
  })

  it('shows an empty-page instruction and keeps frozen images read-only', async () => {
    const { ingest } = await openStudio()
    const layout = studio().layout!
    useResumeStore.setState({ layout: { pages: [], overflows: [], blocks: [] } })
    render(<PhotoPanel />)
    expect(screen.getByText(/先在组合中添加正文/u)).toBeInTheDocument()
    expect(screen.queryByLabelText('选择本地图片')).toBeNull()
    await act(async () => {
      useResumeStore.setState({ layout })
      await studio().freeze()
    })
    expect(screen.getByText(/已定稿/u)).toBeInTheDocument()
    expect(await studio().savePhoto({ box, pageIndex: 0, file: new Blob(['photo'], { type: 'image/png' }) })).toBe(false)
    expect(ingest).not.toHaveBeenCalled()
  })
})

describe('image revisions', () => {
  it('moves, resizes, replaces and removes a block as individual undoable edits', async () => {
    const { read, ingest } = await openStudio()
    const first = new Blob(['first'], { type: 'image/png' })
    const second = new Blob(['second'], { type: 'image/jpeg' })
    expect(await studio().savePhoto({ pageIndex: 0, box, file: first })).toBe(true)
    const original = images()[0]!
    expect(studio().selection).toEqual({ kind: 'block', blockId: `free:${original.id}` })
    const start = studio().revisions.length
    const target = { blockId: original.id, pageIndex: 0 }
    expect(await studio().savePhoto({ ...target, box: { ...box, y: 120 } })).toBe(true)
    expect(await studio().savePhoto({ ...target, box: { ...box, y: 120, width: 75, height: 100 } })).toBe(true)
    expect(await studio().savePhoto({ ...target, box })).toBe(true)
    expect(images()).toEqual([original])
    expect(ingest).toHaveBeenCalledTimes(1)
    expect(await studio().savePhoto({ ...target, box, file: second })).toBe(true)
    const replacement = images()[0]!
    expect(replacement).toMatchObject({ ...box, id: original.id, zIndex: original.zIndex })
    expect(replacement.attachmentId).not.toBe(original.attachmentId)
    expect(new TextDecoder().decode(await read(replacement.attachmentId!))).toBe('second')
    expect(await studio().removePhoto(original.id)).toBe(true)
    expect(images()).toHaveLength(0)
    expect(studio().revisions).toHaveLength(start + 5)
    await studio().undo()
    expect(images()).toEqual([replacement])
    await studio().undo()
    expect(images()).toEqual([original])
    expect(new TextDecoder().decode(await read(original.attachmentId!))).toBe('first')
    await studio().redo()
    expect(images()).toEqual([replacement])
  })

  it('rejects a missing or non-image replacement target and stale revisions without adding a block', async () => {
    const { root, ingest } = await openStudio()
    const resumeId = PREVIEW_CLASSIC_RESUME_ID
    const expectedRevision = studio().resume!.currentRevision
    const text = await root.resume.addCanvasBlock({ resumeId, pageIndex: 0, kind: 'text', box, text: 'Title' })
    const { id } = await ingest({ kind: 'image', mimeType: 'image/png', bytes: new Uint8Array([1, 2, 3]) })
    const input = { resumeId, pageIndex: 0, box, kind: 'image' as const, attachmentId: id }
    const pdf = await ingest({ kind: 'file', mimeType: 'application/pdf', bytes: new Uint8Array([4, 5, 6]) })
    await expect(root.resume.addCanvasBlock({ ...input, attachmentId: pdf.id })).rejects.toMatchObject({ code: 'unsupportedImageType' })
    await expect(root.resume.addCanvasBlock({ ...input, expectedRevision })).rejects.toMatchObject({ code: 'revisionMismatch' })
    await expect(root.resume.addCanvasBlock({ ...input, replaceImageBlockId: asCanvasBlockId('absent') }))
      .rejects.toMatchObject({ code: 'canvasBlockNotFound' })
    await expect(root.resume.addCanvasBlock({ ...input, replaceImageBlockId: text.block.id }))
      .rejects.toMatchObject({ code: 'invalidFieldValue' })
    expect((await root.resume.renderResume(resumeId)).resume.document.canvas.freeBlocks).toEqual([text.block])
  })

  it('does not insert a photo if its document was switched while reading the file', async () => {
    const { ingest, root } = await openStudio()
    const file = new Blob(['photo'], { type: 'image/png' })
    const read = vi.spyOn(file, 'arrayBuffer').mockImplementation(async () => {
      await studio().select(PREVIEW_TWO_COLUMN_RESUME_ID)
      return new ArrayBuffer(4)
    })
    expect(await studio().savePhoto({ box, pageIndex: 0, file })).toBe(false)
    expect(read).toHaveBeenCalledOnce()
    expect(ingest).not.toHaveBeenCalled()
    expect(studio().selectedId).toBe(PREVIEW_TWO_COLUMN_RESUME_ID)
    expect((await root.resume.renderResume(PREVIEW_CLASSIC_RESUME_ID)).resume.document.canvas.freeBlocks).toEqual([])
  })
})
