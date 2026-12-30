/**
 * @file Sidebar
 * @description Groups local workspace entry points, editor toggles and recent
 * conversations. The shell resolves compact layout and guards panel changes;
 * collapsing the rail never changes the underlying workspace selection.
 */

import { useState } from 'react'
import { ConversationList } from '../features/conversation/ConversationList'
import { useProviderStore } from '../features/conversation/stores/providerStore'
import { WorkspaceNav } from '../features/workspace/WorkspaceNav'
import { Button } from './components/Button'
import { Icon, ResumeMark } from './components/Icon'
import { IconButton } from './components/IconButton'
import { ShortcutKeys, primaryModifierLabel } from './components/Kbd'
import { Popover } from './components/Popover'
import { Tooltip } from './components/Tooltip'
import { describeProviderStatus, isConfiguredProvider } from './providerStatus'
import { useShellStore } from './stores/shellStore'

export interface SidebarProps {
  readonly collapsed: boolean
  readonly onToggleSidebar: () => void
  readonly onTogglePanel: (panel: 'info' | 'resume') => void
  readonly onConversation: (open: () => void) => void
  readonly onNewConversation: () => void
  readonly onSearch: () => void
}

function ProviderSummary({ collapsed }: { readonly collapsed: boolean }) {
  const [open, setOpen] = useState(false)
  const active = useProviderStore((state) =>
    state.providers.find((provider) => provider.config.id === state.activeProviderId),
  )
  const probe = useProviderStore((state) => active && state.tested[active.config.id])
  const status = describeProviderStatus(isConfiguredProvider(active) ? active.config.name : null)
  const label = probe ? (probe.ok ? '模型连接正常' : '模型连接失败') : status.label
  const tone = probe ? (probe.ok ? 'success' : 'danger') : status.tone

  return (
    <div className="popover-anchor">
      <button
        type="button"
        className="sidebar-item sidebar-provider"
        aria-label={label}
        title={collapsed ? label : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <Icon name="plug" />
        {collapsed ? null : <span className="sidebar-item-label">{label}</span>}
        <span className={`status-dot status-dot-${tone}`} aria-hidden="true" />
      </button>
      <Popover open={open} label="模型服务状态" align="start" onClose={() => setOpen(false)}>
        <p className="popover-title">{label}</p>
        <p className="popover-body">{probe ? active?.config.name : status.detail}</p>
        <Button
          size="small"
          variant="secondary"
          onClick={() => {
            setOpen(false)
            useShellStore.getState().openSettings('model')
          }}
        >
          打开模型服务设置
        </Button>
      </Popover>
    </div>
  )
}

export function Sidebar({
  collapsed,
  onToggleSidebar,
  onTogglePanel,
  onConversation,
  onNewConversation,
  onSearch,
}: SidebarProps) {
  const rightPanel = useShellStore((state) => state.rightPanel)
  const openSettings = useShellStore((state) => state.openSettings)
  const settingsOpen = useShellStore((state) => state.settingsOpen)
  return (
    <aside
      className={collapsed ? 'sidebar sidebar-collapsed' : 'sidebar'}
      aria-label="工作台侧边栏"
      data-region="sidebar"
      tabIndex={-1}
    >
      <div className="sidebar-brand">
        {collapsed ? null : <ResumeMark />}
        {collapsed ? null : <span className="brand-name">ReResume</span>}
        <button
          type="button"
          className="brand-toggle"
          aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
          title={collapsed ? '展开侧边栏' : '收起侧边栏'}
          aria-expanded={!collapsed}
          onClick={onToggleSidebar}
        >
          {collapsed ? <ResumeMark /> : null}
          <Icon name="panel-left" size={18} />
        </button>
      </div>
      <div className="sidebar-primary">
        <button
          type="button"
          className="sidebar-item sidebar-create"
          aria-label={collapsed ? '新建对话' : `新建对话 ${primaryModifierLabel()} N`}
          aria-keyshortcuts="Control+N Meta+N"
          title={collapsed ? '新建对话' : undefined}
          onClick={onNewConversation}
        >
          <Icon name="plus" size={18} />
          {collapsed ? null : (
            <>
              <span className="sidebar-item-label">新建对话</span>
              <span className="sidebar-create-hint" aria-hidden="true">{primaryModifierLabel()} N</span>
            </>
          )}
        </button>
      </div>
      <nav className="sidebar-nav" aria-label="工作台视图">
        <p className="sidebar-section-label">{collapsed ? null : '工作空间'}</p>
        <WorkspaceNav collapsed={collapsed} />
        <p className="sidebar-section-label">{collapsed ? null : '简历'}</p>
        {(['info', 'resume'] as const).map((panel) => {
          const label = panel === 'info' ? '简历信息' : '简历创作'
          const visible = rightPanel === panel || rightPanel === 'both'
          return (
            <Tooltip key={panel} label={label} placement="top">
              <button
                type="button"
                className={visible ? 'sidebar-item sidebar-item-active' : 'sidebar-item'}
                aria-label={label}
                aria-pressed={visible}
                aria-controls="panel-dock"
                aria-expanded={visible}
                onClick={() => onTogglePanel(panel)}
              >
                <Icon name={panel === 'info' ? 'id-card' : 'pen'} />
                {collapsed ? null : <span className="sidebar-item-label">{label}</span>}
              </button>
            </Tooltip>
          )
        })}
      </nav>
      <div className="sidebar-conversations">
        {collapsed ? (
          <Tooltip label="搜索对话" placement="top">
            <button type="button" className="sidebar-item" aria-label="搜索对话" onClick={onSearch}>
              <Icon name="message-square" />
            </button>
          </Tooltip>
        ) : (
          <div className="sidebar-history-head">
            <span className="sidebar-section-label">对话记录</span>
            <IconButton icon="search" size="small" label="搜索对话" onClick={onSearch} />
          </div>
        )}
        <ConversationList collapsed={collapsed} onConversation={onConversation} onNewConversation={onNewConversation} />
      </div>
      <div className="sidebar-foot">
        <ProviderSummary collapsed={collapsed} />
        <Tooltip label="设置" placement="top">
          <button
            type="button"
            className="sidebar-item sidebar-settings"
            aria-label={`设置 ${primaryModifierLabel()} + ,`}
            aria-current={settingsOpen ? 'page' : undefined}
            onClick={() => openSettings()}
          >
            <Icon name="settings" />
            {collapsed ? null : (
              <>
                <span className="sidebar-item-label">设置</span>
                <span aria-hidden="true"><ShortcutKeys keys={[primaryModifierLabel(), ',']} /></span>
              </>
            )}
          </button>
        </Tooltip>
      </div>
    </aside>
  )
}
