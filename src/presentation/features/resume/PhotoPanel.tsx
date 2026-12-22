/**
 * @file PhotoPanel
 * @description Inspect and place local headshots, portfolio images and QR codes.
 * A prepared image remains a browser blob until confirmation. Page coordinates
 * come from the same projection as the canvas; only the store writes revisions.
 */

import { useMemo, useRef, useState } from 'react'
import type { CanvasBox } from '../../../application/resume/addCanvasBlock'
import type { CanvasBlock } from '../../../domain/resume/CanvasLayout'
import { pageHeight, pageWidth } from '../../../domain/resume/PageSetup'
import type { Resume } from '../../../domain/resume/Resume'
import { resolveTemplate } from '../../../domain/resume/Template'
import { asLayoutBlockId } from '../../../domain/shared/branded-id'
import { Button } from '../../app/components/Button'
import { Slider } from '../../app/components/Slider'
import { projectResume, type ProjectedPage } from '../../canvas/canvasProjection'
import { fitPhoto, overlapsPhoto, photoArea, suggestPhoto, widthRange } from './photoPlacement'
import { PHOTO_LIMIT_MB, PHOTO_MIMES, preparePhoto, type PhotoPurpose, type PreparedPhoto } from './photoRaster'
import { useResumeStore } from './resumeStore'
import { usePhotoImage } from './usePhotoImage'
import './photo.css'

const OPTIONS = [
  { purpose: 'portrait', label: '证件照', hint: '3:4 居中裁剪', path: 'M4 2h16v20H4zM8.5 9a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M6 21v-2a6 5 0 0 1 12 0v2' },
  { purpose: 'portfolio', label: '作品图', hint: '保留原比例', path: 'M2 4h20v16H2zM2 16l6-6 6 6 3-3 5 5M14 9a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0' },
  { purpose: 'qr', label: '二维码', hint: '方形白底', path: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM21 14v3m-7 4h3m4-1v1' },
] as const

interface Preview extends PreparedPhoto {
  readonly original?: CanvasBlock
  readonly pageIndex: number
}

function points(value: number) {
  return `${Math.round(value)} pt`
}

function Thumbnail({ block }: { readonly block: CanvasBlock }) {
  const image = usePhotoImage(block.attachmentId)
  return image ? <img src={image.src} alt="" /> : <span>{image === null ? '缺失' : '…'}</span>
}

interface InspectorProps {
  readonly resume: Resume
  readonly page: ProjectedPage
  readonly original?: CanvasBlock
  readonly preview: Preview | null
  readonly disabled: boolean
  readonly onCancel: () => void
  readonly onReplace: () => void
}

function PhotoInspector({ resume, page, original, preview, disabled, onCancel, onReplace }: InspectorProps) {
  const [draft, setDraft] = useState<CanvasBox | null>(null)
  const image = usePhotoImage(preview?.file ?? original?.attachmentId ?? null)
  const savePhoto = useResumeStore((state) => state.savePhoto)
  const removePhoto = useResumeStore((state) => state.removePhoto)
  const setup = resume.document.pageSetup
  const centered = resolveTemplate(resume.document.templateId).tokens.headerLayout === 'centered'
  const area = useMemo(() => photoArea(setup, page.blocks, centered, original?.id), [setup, page, centered, original])
  const ratio = preview?.ratio ?? (original ? original.width / original.height : 1)
  const purpose = preview?.purpose ?? 'portfolio'
  const initial = useMemo(() => original
    ? fitPhoto(area, ratio, original)
    : suggestPhoto(area, purpose, ratio), [original, area, purpose, ratio])
  const box = draft ?? initial
  const { min, max } = widthRange(area, ratio)
  const overlap = overlapsPhoto(area, box)
  const changed = preview || !original || original.pageIndex !== page.pageIndex ||
    original.x !== box.x || original.y !== box.y || original.width !== box.width || original.height !== box.height
  const adjust = (patch: Partial<CanvasBox>) => setDraft(fitPhoto(area, ratio, { ...box, ...patch }))
  const submit = () => {
    void savePhoto({ box, blockId: original?.id, pageIndex: page.pageIndex, file: preview?.file })
  }
  return (
    <section className="photo-inspector" aria-label="图片预览与布局">
      <div className="photo-row">
        <h3 className="studio-subtitle">{preview ? '本地预览' : '已选图片'} · 第 {page.pageIndex + 1} 页</h3>
        <span>{Math.round(box.width)} × {points(box.height)}</span>
      </div>
      <div className="photo-preview">
        {image ? <img src={image.src} alt="图片预览" /> : <span>{image === null ? '图片缺失，请替换' : '读取中…'}</span>}
        <svg role="img" aria-label="图片在页面上的位置" viewBox={`0 0 ${pageWidth(setup)} ${pageHeight(setup)}`}>
          {area.occupied.map(({ x, y, width, height }, index) => (
            <rect key={index} x={x} y={y} width={width} height={height} fill="#d7dce0" />
          ))}
          <rect {...box} fill={overlap ? 'var(--status-danger)' : 'var(--accent)'} />
          {image ? <image href={image.src} {...box} /> : null}
          <rect {...box} fill="none" stroke={overlap ? 'var(--status-danger)' : 'var(--accent)'} strokeWidth="8" />
        </svg>
      </div>
      {resume.status !== 'frozen' && (
        <fieldset className="studio-fieldset" disabled={disabled}>
          <legend className="studio-legend">等比缩放与定位</legend>
          {min <= max ? (
            <>
              <Slider label="图片宽度" min={min} max={max} step={1} value={box.width} formatValue={points} onChange={(width) => adjust({ width })} />
              <Slider label="距纸张左侧" min={area.left} max={area.right - box.width} step={1} value={box.x} formatValue={points} onChange={(x) => adjust({ x })} />
              <Slider label="距纸张顶部" min={area.top} max={area.bottom - box.height} step={1} value={box.y} formatValue={points} onChange={(y) => adjust({ y })} />
              <div className="photo-row">
                <Button size="small" onClick={() => setDraft(suggestPhoto(area, purpose, ratio, box.width))}>寻找空白</Button>
                {overlap ? <span role="status" className="photo-warning">可能遮挡正文或其他图片</span> : null}
              </div>
            </>
          ) : <p className="photo-warning">图片比例超出可用空间，请替换图片。</p>}
          <div className="photo-actions">
            <Button size="small" variant="primary" disabled={!changed || min > max || (!!preview && !image)} onClick={submit}>
              {preview ? original ? '确认替换' : '插入图片' : '应用调整'}
            </Button>
            {preview ? <Button size="small" onClick={onCancel}>取消</Button> : null}
            {!preview && original ? (
              <>
                <Button size="small" onClick={onReplace}>替换</Button>
                <Button size="small" variant="ghost" className="photo-remove" onClick={() => void removePhoto(original.id)}>移除</Button>
              </>
            ) : null}
          </div>
        </fieldset>
      )}
    </section>
  )
}

function PhotoWorkspace({ resume, pages }: { readonly resume: Resume; readonly pages: readonly ProjectedPage[] }) {
  const currentPage = useResumeStore((state) => state.currentPage)
  const selection = useResumeStore((state) => state.selection)
  const busy = useResumeStore((state) => state.committing || state.agentBusy)
  const available = useResumeStore((state) => !!state.services?.attachments)
  const fileInput = useRef<HTMLInputElement>(null)
  const purpose = useRef<PhotoPurpose>('portrait')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [replacing, setReplacing] = useState<CanvasBlock | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const photos = resume.document.canvas.freeBlocks.filter((block) => block.kind === 'image')
  const selected = photos.find((block) => selection.kind === 'block' && selection.blockId === `free:${block.id}`)
  const original = preview ? preview.original : selected ?? photos.find((item) => item.pageIndex === currentPage)
  const page = pages[preview?.pageIndex ?? original?.pageIndex ?? currentPage] ?? pages[currentPage]
  const frozen = resume.status === 'frozen'
  const disabled = frozen || busy || loading
  const choose = async (file: File) => {
    setLoading(true)
    setError('')
    try {
      const prepared = await preparePhoto(file, purpose.current)
      const pageIndex = replacing && pages[replacing.pageIndex] ? replacing.pageIndex : currentPage
      setPreview({ ...prepared, pageIndex, original: replacing ?? undefined })
      setReplacing(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法读取图片，请重新选择。')
    } finally {
      setLoading(false)
    }
  }
  return (
    <div className="studio-stack photo-panel">
      <div className="studio-section-head">
        <div className="photo-row">
          <h3 className="studio-subtitle">{replacing ? '选择替换类型' : '简历配图'}</h3>
          {replacing ? <Button size="small" variant="ghost" disabled={loading} onClick={() => setReplacing(null)}>取消替换</Button>
            : pages.length > 0 ? <span>当前第 {currentPage + 1} 页</span> : null}
        </div>
        <p className="studio-hint">{frozen ? '已定稿，复制为草稿后可编辑图片。' : pages.length === 0
          ? '请先在组合中添加正文，生成页面后再插入图片。'
          : `仅在本机处理 · JPG、PNG、WebP · 每张 ≤ ${PHOTO_LIMIT_MB} MB`}</p>
      </div>
      {!preview && !frozen && pages.length > 0 ? (
        <div className="photo-options">
          <input
            hidden ref={fileInput} type="file" aria-label="选择本地图片" accept={PHOTO_MIMES.join(',')}
            disabled={disabled || !available}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) void choose(file)
            }}
          />
          {OPTIONS.map((option) => (
            <button
              type="button" key={option.purpose} disabled={disabled || !available}
              aria-label={`${replacing ? '替换为' : '添加'}${option.label}`}
              onClick={() => { purpose.current = option.purpose; fileInput.current?.click() }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true"><path d={option.path} /></svg>
              {option.label}<small>{option.hint}</small>
            </button>
          ))}
        </div>
      ) : null}
      {loading ? <p role="status" className="studio-hint">正在本机处理图片…</p> : null}
      {error ? <p role="alert" className="photo-warning">{error}</p> : null}
      {!preview && !replacing && photos.length > 0 ? (
        <div className="photo-list" role="group" aria-label="简历中的图片">
          {photos.map((block, index) => (
            <button
              type="button" key={block.id} disabled={busy || loading} aria-pressed={original?.id === block.id}
              aria-label={`图片 ${index + 1}，第 ${block.pageIndex + 1} 页`}
              onClick={() => {
                const store = useResumeStore.getState()
                store.selectBlock(asLayoutBlockId(`free:${block.id}`))
                if (pages[block.pageIndex]) store.requestPage(block.pageIndex)
              }}
            >
              <Thumbnail block={block} />
              <span>{pages[block.pageIndex] ? `第 ${block.pageIndex + 1} 页` : '已越界'}</span>
            </button>
          ))}
        </div>
      ) : null}
      {original && !pages[original.pageIndex] && !frozen && !preview ? (
        <div className="photo-actions">
          <span className="photo-warning">原页面已不存在。{page ? '应用调整可移至当前页。' : ''}</span>
          {!page ? <Button size="small" disabled={disabled} onClick={() => void useResumeStore.getState().removePhoto(original.id)}>移除图片</Button> : null}
        </div>
      ) : null}
      {!replacing && page && (original || preview) ? (
        <PhotoInspector
          key={`${original?.id ?? 'new'}:${preview ? 'preview' : 'existing'}:${page.pageIndex}`}
          resume={resume} page={page} original={original} preview={preview} disabled={disabled}
          onCancel={() => setPreview(null)} onReplace={() => { setError(''); setReplacing(original ?? null) }}
        />
      ) : null}
    </div>
  )
}

export function PhotoPanel() {
  const resume = useResumeStore((state) => state.resume)
  const layout = useResumeStore((state) => state.layout)
  const materialized = useResumeStore((state) => state.materialized)
  const pages = useMemo(() => resume && layout && materialized
    ? projectResume(materialized, layout, resume.document.pageSetup).pages : [], [resume, layout, materialized])
  return resume ? <PhotoWorkspace key={`${resume.id}:${resume.currentRevision}:${resume.status}`} resume={resume} pages={pages} /> : null
}
