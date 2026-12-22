/**
 * @file ResumePanelReady
 * @description The ready layout of the resume studio: identity and revision
 * bars, notices, the canvas and the three editing tabs. The panel decides when
 * this layout exists; this component only renders it.
 */

import type { Resume } from '../../../domain/resume/Resume'
import { resolveTemplate } from '../../../domain/resume/Template'
import { Icon } from '../../app/components/Icon'
import { TabList } from '../../app/components/Tabs'
import { CanvasViewport } from '../../canvas/CanvasViewport'
import { AppearancePanel } from './AppearancePanel'
import { CompositionEditor } from './CompositionEditor'
import { PageSetupPanel } from './PageSetupPanel'
import { resumeStatusLabel } from './resumeFormat'
import { ResumeLifecycle } from './ResumeLifecycle'
import { ResumeNotices } from './ResumeNotices'
import { ResumeToolbar } from './ResumeToolbar'
import type { StudioTab } from './resumeStore'

const TABS = [
  { id: 'composition' as const, label: '组合' },
  { id: 'appearance' as const, label: '外观' },
  { id: 'page' as const, label: '页面' },
]

export function ResumePanelReady({
  resume,
  activeTab,
  onTabChange,
  onAddToConversation,
}: {
  readonly resume: Resume
  readonly activeTab: StudioTab
  readonly onTabChange: (tab: StudioTab) => void
  readonly onAddToConversation?: (resume: Resume) => void
}) {
  return (
    <div className="resume-panel" data-frozen={resume.status === 'frozen' ? 'true' : undefined}>
      <ResumeLifecycle />
      <ResumeToolbar key={resume.id} onAddToConversation={onAddToConversation} />
      <ResumeNotices />
      <div className="studio-canvas">
        <CanvasViewport />
      </div>
      <section className="studio-editors" aria-label="简历编辑">
        <div className="studio-editor-tabs">
          <TabList tabs={TABS} active={activeTab} onChange={onTabChange} label="简历编辑分区" />
          <button
            type="button"
            className="studio-style-jump"
            title={`${resumeStatusLabel(resume.status)} · ${resume.document.sections.length} 章 · 查看全部模板`}
            onClick={(event) => {
              onTabChange('appearance')
              const scroller = event.currentTarget.closest('.studio-editors')?.querySelector('.studio-editor-scroll')
              if (scroller) scroller.scrollTop = 0
            }}
          >
            <Icon name="palette" size={14} />
            <span>{resolveTemplate(resume.document.templateId).name} · 换样式</span>
          </button>
        </div>
        <div
          className="studio-editor-scroll"
          role="tabpanel"
          id={`tabpanel-${activeTab}`}
          aria-labelledby={`tab-${activeTab}`}
          tabIndex={0}
        >
          {activeTab === 'composition' ? <CompositionEditor key={resume.id} /> : null}
          {activeTab === 'appearance' ? <AppearancePanel key={resume.id} /> : null}
          {activeTab === 'page' ? <PageSetupPanel key={resume.id} /> : null}
        </div>
      </section>
    </div>
  )
}
