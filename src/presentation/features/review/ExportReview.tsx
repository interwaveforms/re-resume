/** @file ExportReview Exporting a proposal never accepts it into the editable document. */
import { useEffect, useState } from 'react'
import { useServices } from '../../app/ApplicationServicesProvider'
import type { Resume } from '../../../domain/resume/Resume'
import type { ResumeDocumentState } from '../../../domain/resume/DocumentState'
import type { ReviewView } from '../../../application/workspace/review'

export function ExportReview({
  resume,
  onChange,
}: {
  readonly resume: Resume
  readonly onChange: (document: ResumeDocumentState | null) => void
}) {
  const { workspace } = useServices()
  const [view, setView] = useState<ReviewView | null>(null)
  const [error, setError] = useState(false)
  const [preview, setPreview] = useState(false)
  useEffect(() => {
    if (!workspace || resume.status !== 'draft') return
    let live = true
    const load = () => {
      onChange(null)
      void workspace.inspect(resume.id).then(
        ({ view: data }) => {
          if (live) {
            setView(data)
            setError(false)
            setPreview(false)
          }
        },
        () => {
          if (live) setError(true)
        },
      )
    }
    load()
    const off = workspace.desk.subscribe(load)
    return () => {
      live = false
      off()
    }
  }, [workspace, resume.id, resume.status, onChange])
  if (error) return <p role="alert">建议读取失败，仅导出已确认内容。</p>
  if (!view?.items.length) return null
  const conflict = view.items.some((row) => row.conflict)
  return (
    <fieldset className="ws-export">
      <legend>{view.items.length} 项修改待审阅</legend>
      <label>
        <input
          type="radio"
          name="export-scope"
          checked={!preview}
          onChange={() => {
            setPreview(false)
            onChange(null)
          }}
        />{' '}
        仅已确认内容
      </label>
      <label>
        <input
          type="radio"
          name="export-scope"
          checked={preview}
          disabled={conflict}
          onChange={() => {
            setPreview(true)
            onChange(view.document)
          }}
        />{' '}
        含待审阅建议
      </label>
      <p>{conflict ? '存在冲突。请先审阅，再导出建议稿。' : '导出不会接受或拒绝任何修改。'}</p>
    </fieldset>
  )
}
