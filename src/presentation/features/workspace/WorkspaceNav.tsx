/**
 * @file WorkspaceNav
 * @description Profile, jobs and source material share a single keyboard-contained
 * work surface. Its position is independent of the conversation and canvas widths.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useServices } from '../../app/ApplicationServicesProvider'
import { Tooltip } from '../../app/components/Tooltip'
import { Icon } from '../../app/components/Icon'
import type { WorkspaceService } from '../../../bootstrap/wiring/workspace'
import { openWorkspacePanel, useWorkspacePanel } from './workspacePanel'
import { SpaceSettings } from './SpaceSettings'
import { Jobs } from './Jobs'
import { Materials } from './Materials'
import { ReviewPanel } from '../review/ReviewPanel'
import './workspace.css'

const pages = [
  { key: 'spaces', title: '身份与空间', path: 'M3 8l9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5' },
  { key: 'jobs', title: '岗位库', path: 'M3 7h18v13H3zM8 7V4h8v3M3 11l9 3 9-3M12 12v4' },
  { key: 'materials', title: '素材与匹配', path: 'M4 4h11v16H4zM8 9h4M8 13h4M18 6l3 12' },
  { key: 'review', title: '变更审阅', path: 'M20 12v8H4V4h10M8 11l4 4 9-10' },
] as const

export function WorkspaceNav({ collapsed }: { readonly collapsed: boolean }) {
  const { workspace } = useServices()
  return workspace ? <Navigation workspace={workspace} collapsed={collapsed} /> : null
}
function Navigation({
  workspace,
  collapsed,
}: {
  readonly workspace: WorkspaceService
  readonly collapsed: boolean
}) {
  const { session } = workspace
  const tab = useWorkspacePanel((s) => s.tab)
  const dialog = useRef<HTMLDivElement>(null)
  useSyncExternalStore(session.subscribe, session.snapshot)
  const open = tab !== null
  useEffect(() => {
    if (!open) return
    const trigger = document.activeElement
    const node = dialog.current
    node?.focus()
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        openWorkspacePanel(null)
      } else if (event.key === 'Tab' && node) {
        const targets = Array.from(
          node.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), summary',
          ),
        ).filter((el) => el.getClientRects().length)
        const first = targets[0]
        const last = targets[targets.length - 1]
        if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === node)
        ) {
          event.preventDefault()
          last?.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first?.focus()
        }
      }
    }
    // Let controls consume Escape before the sheet, and the sheet before the shell.
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('keydown', key)
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [open])
  return (
    <>
      {pages.slice(0, 3).map(({ key, title, path }) => (
        <Tooltip key={key} label={title} placement="top">
          <button
            type="button"
            className={`sidebar-item${key === tab ? ' sidebar-item-active' : ''}`}
            aria-label={key === 'spaces' && !collapsed ? `${session.space.name} · ${title}` : title}
            onClick={() => openWorkspacePanel(key)}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              aria-hidden="true"
              stroke="currentColor"
              fill="none"
              strokeWidth="1.8"
              strokeLinejoin="round"
              strokeLinecap="round"
            >
              <path d={path} />
            </svg>
            {collapsed ? null : (
              <span className="sidebar-item-label">
                {key === 'spaces' ? session.space.name : title}
              </span>
            )}
          </button>
        </Tooltip>
      ))}
      {open &&
        createPortal(
          <div
            className="ws-shade"
            onMouseDown={(e) => {
              if (!e.defaultPrevented && e.target === e.currentTarget) openWorkspacePanel(null)
            }}
          >
            <div
              className="ws-sheet"
              role="dialog"
              aria-modal="true"
              aria-label={pages.find((page) => page.key === tab)?.title}
              tabIndex={-1}
              ref={dialog}
            >
              <header>
                <div>
                  <strong>{session.profile.name}</strong>
                  <span> / </span>
                  {session.space.name}
                </div>
                <button
                  type="button"
                  aria-label="关闭工作空间面板"
                  onClick={() => openWorkspacePanel(null)}
                >
                  <Icon name="close" size={16} />
                </button>
              </header>
              <nav aria-label="工作空间功能">
                {pages.map((page) => (
                  <button
                    key={page.key}
                    type="button"
                    aria-pressed={page.key === tab}
                    onClick={() => openWorkspacePanel(page.key)}
                  >
                    {page.title}
                  </button>
                ))}
              </nav>
              <div className="ws-page" key={tab}>
                {tab === 'spaces' && <SpaceSettings workspace={workspace} />}
                {tab === 'jobs' && <Jobs workspace={workspace} />}
                {tab === 'materials' && <Materials workspace={workspace} />}
                {tab === 'review' && <ReviewPanel workspace={workspace} />}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
