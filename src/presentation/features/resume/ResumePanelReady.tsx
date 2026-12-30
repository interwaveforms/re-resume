/**
 * @file ResumePanelReady
 * @description Size the inspector against the dock, not the window. The same
 * canvas remains mounted across resizes to preserve selection and zoom.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import type { Resume } from '../../../domain/resume/Resume'
import { resolveTemplate } from '../../../domain/resume/Template'
import { Icon } from '../../app/components/Icon'
import { TabList } from '../../app/components/Tabs'
import { CanvasViewport } from '../../canvas/CanvasViewport'
import { AppearancePanel } from './AppearancePanel'
import { CompositionEditor } from './CompositionEditor'
import { PageSetupPanel } from './PageSetupPanel'
import { PhotoPanel } from './PhotoPanel'
import { ResumeLifecycle } from './ResumeLifecycle'
import { ResumeNotices } from './ResumeNotices'
import { ResumeToolbar } from './ResumeToolbar'
import type { StudioTab } from './resumeStore'

const TABS = [
  { id: 'composition' as const, label: '组合' },
  { id: 'appearance' as const, label: '外观' },
  { id: 'image' as const, label: '图片' },
  { id: 'page' as const, label: '页面' },
]

export function ResumePanelReady({
  resume, activeTab, onTabChange, onAddToConversation,
}: {
  readonly resume: Resume
  readonly activeTab: StudioTab
  readonly onTabChange: (tab: StudioTab) => void
  readonly onAddToConversation?: (resume: Resume) => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const [tier, setTier] = useState('stacked')
  useLayoutEffect(() => {
    const node = panel.current
    if (!node) return
    const measure = () => {
      const width = node.clientWidth
      setTier(width >= 800 ? 'spread' : width < 490 ? 'compact' : 'stacked')
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const template = resolveTemplate(resume.document.templateId)
  return (
    <div ref={panel} className="resume-panel" data-layout={tier} data-frozen={resume.status === 'frozen' ? 'true' : undefined}>
      <ResumeLifecycle />
      <ResumeToolbar key={resume.id} onAddToConversation={onAddToConversation} />
      <ResumeNotices />
      <div className="studio-workbench">
        <div className="studio-canvas">
          <CanvasViewport />
        </div>
        <section className="studio-editors" aria-label="简历编辑">
          <div className="studio-editor-tabs">
            <TabList tabs={TABS} active={activeTab} onChange={onTabChange} label="简历编辑分区" />
            <button
              type="button"
              className="studio-style-jump"
              title={`当前模板：${template.name} · 换样式`}
              aria-label={`${template.name} · 换样式`}
              onClick={() => {
                onTabChange('appearance')
                if (scroll.current) scroll.current.scrollTop = 0
              }}
            >
              <Icon name="palette" size={15} />
              <span>{template.name} · 换样式</span>
            </button>
          </div>
          <div
            ref={scroll}
            key={`${resume.id}:${activeTab}`}
            className="studio-editor-scroll"
            role="tabpanel"
            id={`tabpanel-${activeTab}`}
            aria-labelledby={`tab-${activeTab}`}
            tabIndex={0}
          >
            {activeTab === 'composition' && <CompositionEditor />}
            {activeTab === 'appearance' && <AppearancePanel />}
            {activeTab === 'image' && <PhotoPanel />}
            {activeTab === 'page' && <PageSetupPanel />}
          </div>
        </section>
      </div>
    </div>
  )
}
