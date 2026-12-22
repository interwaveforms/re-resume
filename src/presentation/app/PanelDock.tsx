/**
 * @file PanelDock
 * @description The right-hand tool area: one panel, both panels side by side,
 * or — below the wide breakpoint with both open — one panel at a time behind
 * tabs. It owns the drag edge between itself and the conversation.
 *
 * Responsibilities:
 * - Render the open panel or panels and the header that closes them
 * - Split the dock in two when both panels are open on a wide window, with a
 *   draggable divider between the panes
 * - Hide itself when no panel is open; the window allocates no width for it
 *
 * Constraints:
 * - The panel contents belong to the information and resume features; this
 *   file only frames them and routes their close command. Switching between
 *   single and split layout preserves each visible editor's component identity.
 * - A close is a navigation away from the information panel, so it goes through
 *   the panel's unsaved-draft guard rather than writing the shell state here.
 * - While closed, the contents are unmounted rather than hidden: a region that
 *   cannot be seen must not keep its buttons in the tab order.
 */

import { useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { PANEL_WIDTH_MIN } from '../../domain/settings/AppSettings'
import { Icon } from './components/Icon'
import { IconButton } from './components/IconButton'
import { TabList } from './components/Tabs'
import { InfoPanel } from '../features/info/InfoPanel'
import { requestInfoPanelClose } from '../features/info/panelBridge'
import { useInfoStore } from '../features/info/stores/infoStore'
import { ResumePanel } from '../features/resume/ResumePanel'
import {
  addEntryToConversation,
  addResumeToConversation,
} from '../features/conversation/contextInjection'
import { ResizeHandle } from './ResizeHandle'
import type { LayoutTier } from './useLayoutTier'
import { useShellStore } from './stores/shellStore'

export interface PanelDockProps {
  readonly layout: {
    readonly width: number
    readonly maximum: number
    readonly minimum: number
    readonly split: boolean
    readonly splitWidth: number
  }
  readonly tier: LayoutTier
  readonly focused: boolean
  readonly activeTab: PanelKind
  readonly onTabChange: (panel: PanelKind) => void
}

type PanelKind = 'resume' | 'info'

const PANEL_TABS = [
  { id: 'resume', label: '简历创作' },
  { id: 'info', label: '简历信息' },
] as const satisfies readonly { readonly id: PanelKind; readonly label: string }[]

const PANEL_TITLES: Readonly<Record<PanelKind, string>> = {
  resume: '简历创作',
  info: '简历信息',
}

function DockTitle({ kind }: { readonly kind: PanelKind }) {
  return (
    <h2 className="dock-title">
      <Icon name={kind === 'info' ? 'id-card' : 'pen'} />
      {PANEL_TITLES[kind]}
    </h2>
  )
}

function panelBody(kind: PanelKind) {
  return kind === 'resume' ? (
    <ResumePanel onAddResumeToConversation={addResumeToConversation} />
  ) : (
    <InfoPanel
      onAddEntryToConversation={(entry) =>
        // The chip label needs the custom module names the information panel
        // owns; read at click time so the dock never subscribes to the library.
        addEntryToConversation(entry, useInfoStore.getState().customModules)
      }
    />
  )
}

function DockPane({ kind, split, ratio, tabs, onClose }: {
  readonly kind: PanelKind
  readonly split: boolean
  readonly ratio?: number
  readonly tabs: boolean
  readonly onClose: () => void
}) {
  const title = PANEL_TITLES[kind]
  return (
    <section
      className="dock-pane"
      style={split && ratio !== undefined ? { flex: `0 1 ${ratio * 100}%` } : undefined}
      aria-label={split ? title : undefined}
    >
      {split ? (
        <header className="dock-head">
          <DockTitle kind={kind} />
          <IconButton icon="close" label={`关闭${title}`} size="small" onClick={onClose} />
        </header>
      ) : null}
      <div
        className="dock-body dock-body-fill"
        role={tabs ? 'tabpanel' : undefined}
        id={tabs ? `tabpanel-${kind}` : undefined}
        aria-labelledby={tabs ? `tab-${kind}` : undefined}
      >
        {panelBody(kind)}
      </div>
    </section>
  )
}

/**
 * The divider between the two panes. The split is a view preference of the
 * current window, not a stored setting. Focus mode gives the editor extra
 * room until the user chooses a split. Double-clicking restores equal panes.
 */
function SplitDivider({
  ratio,
  bounds,
  onChange,
}: {
  readonly ratio: number
  readonly bounds: { readonly minimum: number; readonly maximum: number }
  readonly onChange: (ratio: number) => void
}) {
  const drag = useRef<{
    readonly pointerId: number
    readonly rect: DOMRect
    readonly initialRatio: number
  } | null>(null)

  const ratioAt = (clientX: number, rect: DOMRect): number => {
    const raw = rect.width === 0 ? 0.5 : (clientX - rect.left) / rect.width
    return Math.min(bounds.maximum, Math.max(bounds.minimum, raw))
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    const split = event.currentTarget.closest<HTMLElement>('.panel-split')
    if (split === null) return
    event.preventDefault()
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointerId: event.pointerId, rect: split.getBoundingClientRect(), initialRatio: ratio }
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const state = drag.current
    if (state === null || state.pointerId !== event.pointerId) return
    onChange(ratioAt(event.clientX, state.rect))
  }

  const cancelDrag = (): void => {
    if (drag.current === null) return
    onChange(drag.current.initialRatio)
    drag.current = null
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape' && drag.current !== null) {
      event.preventDefault()
      cancelDrag()
      return
    }
    const step = event.shiftKey ? 0.08 : 0.02
    switch (event.key) {
      case 'Home': onChange(bounds.minimum); break
      case 'End': onChange(bounds.maximum); break
      case 'ArrowLeft': onChange(Math.max(bounds.minimum, ratio - step)); break
      case 'ArrowRight': onChange(Math.min(bounds.maximum, ratio + step)); break
      default: return
    }
    event.preventDefault()
  }

  return (
    <div
      className="panel-splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label="调整面板分栏"
      aria-valuenow={Math.round(ratio * 100)}
      aria-valuemin={Math.round(bounds.minimum * 100)}
      aria-valuemax={Math.round(bounds.maximum * 100)}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      title="拖动调整分栏，双击等分"
      onPointerUp={() => { drag.current = null }}
      onPointerCancel={cancelDrag}
      onLostPointerCapture={cancelDrag}
      onDoubleClick={() => onChange(0.5)}
      onKeyDown={onKeyDown}
    />
  )
}

export function PanelDock({ tier, layout, focused, activeTab, onTabChange }: PanelDockProps) {
  const rightPanel = useShellStore((state) => state.rightPanel)
  const setRightWidth = useShellStore((state) => state.setRightWidth)
  const setRightPanel = useShellStore((state) => state.setRightPanel)
  const togglePanel = useShellStore((state) => state.togglePanel)
  const { width: dockWidth, minimum: resizeMinimum, maximum, split: splitView, splitWidth } = layout
  const [splitRatio, setSplitRatio] = useState<number | null>(null)
  const open = rightPanel !== 'none'
  const both = rightPanel === 'both'
  const minimumRatio = Math.min(0.5, PANEL_WIDTH_MIN / Math.max(1, splitWidth))
  const bounds = { minimum: minimumRatio, maximum: 1 - minimumRatio }
  const preferredRatio = splitRatio ?? (focused ? 0.6 : 0.5)
  const renderedRatio = Math.min(bounds.maximum, Math.max(bounds.minimum, preferredRatio))

  const setActiveTab = (panel: PanelKind): void => {
    if (activeTab === 'info' && panel !== activeTab) requestInfoPanelClose(() => onTabChange(panel))
    else onTabChange(panel)
  }

  // A close is a navigation away from the information panel, so it has to pass
  // the panel's unsaved-draft guard first. With the panel not mounted (the
  // resume panel is the only one open) the bridge runs the close immediately.
  const closeAll = (): void => requestInfoPanelClose(() => setRightPanel('none'))
  const closeInfoPane = (): void => requestInfoPanelClose(() => togglePanel('info'))

  return (
    <aside
      id="panel-dock"
      className="panel-dock"
      data-open={open}
      data-split={splitView}
      aria-label="右侧面板"
      // Nothing focusable is rendered while the dock is closed, so hiding it
      // from assistive technology cannot strand the tab order in it.
      aria-hidden={open ? undefined : true}
      data-region={open ? 'panel' : undefined}
      tabIndex={open ? -1 : undefined}
    >
      {open ? (
        <>
          <div className="panel-dock-surface">
            {splitView ? null : (
              <header className="dock-head">
                {both ? (
                  <TabList
                    tabs={PANEL_TABS}
                    active={activeTab}
                    onChange={setActiveTab}
                    label="面板切换"
                    className="tabs-list-dock"
                  />
                ) : (
                  <DockTitle kind={rightPanel} />
                )}
                <IconButton icon="close" label="关闭面板" size="small" onClick={closeAll} />
              </header>
            )}
            <div className="panel-split">
              {splitView || (both ? activeTab : rightPanel) === 'resume' ? (
                <DockPane kind="resume" split={splitView} ratio={renderedRatio} tabs={both && !splitView} onClose={() => togglePanel('resume')} />
              ) : null}
              {splitView ? (
                <SplitDivider ratio={renderedRatio} bounds={bounds} onChange={setSplitRatio} />
              ) : null}
              {splitView || (both ? activeTab : rightPanel) === 'info' ? (
                <DockPane kind="info" split={splitView} tabs={both && !splitView} onClose={closeInfoPane} />
              ) : null}
            </div>
          </div>
          {tier === 'compact' || focused ? null : (
            <ResizeHandle
              width={dockWidth}
              minimum={resizeMinimum}
              maximum={maximum}
              onCommit={(width) => setRightWidth(width, maximum)}
            />
          )}
        </>
      ) : null}
    </aside>
  )
}
