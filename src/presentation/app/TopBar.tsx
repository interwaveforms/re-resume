/**
 * @file TopBar
 * @description Names the active session and exposes command search and layout
 * actions. Only stored sessions can be renamed or removed. Layout changes go
 * through the shell so dismissing the editor can respect unsaved changes.
 */

import { useState } from 'react'
import { useInlineRename } from '../features/conversation/hooks'
import { useConversationStore } from '../features/conversation/stores/conversationStore'
import { useRunStore } from '../features/conversation/stores/runStore'
import { FeatureIcon } from '../features/conversation/icons'
import { formatRelativeTime } from '../features/conversation/time'
import { Dialog } from './components/Dialog'
import { Icon } from './components/Icon'
import { IconButton } from './components/IconButton'
import { primaryModifierLabel } from './components/Kbd'
import { Tooltip } from './components/Tooltip'
import { useShellStore } from './stores/shellStore'

export interface TopBarProps {
  readonly collapsed: boolean
  readonly focused?: boolean
  readonly onCommands?: () => void
  readonly onToggleFocus?: () => void
  readonly onTogglePanel?: (panel: 'info' | 'resume') => void
}

function ConversationTitle({ title, onRename }: {
  readonly title: string
  readonly onRename: (next: string) => Promise<boolean>
}) {
  const { editing, draft, setDraft, titleRef, inputRef, onKeyDown, start, commit } = useInlineRename(title, onRename)
  if (editing) {
    return (
      <input
        ref={inputRef}
        className="topbar-title-input"
        aria-label="会话标题"
        value={draft}
        maxLength={60}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => { void commit() }}
        onKeyDown={onKeyDown}
      />
    )
  }
  return (
    <h1 className="topbar-title">
      <button
        type="button"
        ref={titleRef}
        className="topbar-title-button"
        title="点击重命名会话"
        onClick={start}
      >
        <span>{title}</span>
        <Icon name="pen" size={13} />
      </button>
    </h1>
  )
}

export function TopBar({ collapsed, focused, onCommands, onToggleFocus, onTogglePanel }: TopBarProps) {
  const rightPanel = useShellStore((state) => state.rightPanel)
  const togglePanel = useShellStore((state) => state.togglePanel)
  const conversations = useConversationStore((state) => state.conversations)
  const activeId = useConversationStore((state) => state.activeId)
  const renameConversation = useConversationStore((state) => state.renameConversation)
  const removeConversation = useConversationStore((state) => state.removeConversation)
  const runStatus = useRunStore((state) => state.status)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const conversation = conversations.find((entry) => entry.id === activeId)

  return (
    <header className="topbar">
      <div className="topbar-leading">
        <span className="topbar-path">{collapsed ? 'ReResume' : '工作台'}</span>
        <FeatureIcon name="chevron-right" size={13} />
        {focused || !conversation ? (
          <h1 className="topbar-title">{focused ? '专注编辑' : '新对话'}</h1>
        ) : (
          <ConversationTitle
            key={conversation.id}
            title={conversation.title}
            onRename={(next) => renameConversation(conversation.id, next)}
          />
        )}
        {runStatus !== 'idle' ? (
          <span className="topbar-progress">{runStatus === 'cancelling' ? '正在停止' : '正在生成'}</span>
        ) : conversation && !focused ? (
          <span className="topbar-note">{formatRelativeTime(conversation.updatedAt)}</span>
        ) : null}
        {!conversation || focused ? null : (
          <Tooltip label={runStatus === 'idle' ? '删除对话' : '停止生成后才能删除'} placement="bottom">
            <button
              type="button"
              className="topbar-delete"
              aria-label="删除当前对话"
              disabled={runStatus !== 'idle'}
              onClick={() => setConfirmingDelete(true)}
            >
              <FeatureIcon name="trash" size={15} />
            </button>
          </Tooltip>
        )}
      </div>
      <div className="topbar-actions">
        {onCommands ? (
          <button
            type="button"
            className="topbar-search"
            aria-label={`打开命令面板 ${primaryModifierLabel()} Shift P`}
            aria-haspopup="dialog"
            aria-keyshortcuts="Control+Shift+P Meta+Shift+P"
            onClick={onCommands}
          >
            <Icon name="search" />
            命令面板
            <kbd>{primaryModifierLabel()} Shift P</kbd>
          </button>
        ) : null}
        <span className="topbar-divider" aria-hidden="true" />
        {(['info', 'resume'] as const).map((panel) => {
          const visible = rightPanel === panel || rightPanel === 'both'
          return (
            <IconButton
              key={panel}
              icon={panel === 'info' ? 'id-card' : 'pen'}
              label={panel === 'info' ? '简历信息面板' : '简历创作面板'}
              pressed={visible}
              aria-controls="panel-dock"
              aria-expanded={visible}
              onClick={() => (onTogglePanel ?? togglePanel)(panel)}
            />
          )
        })}
        {onToggleFocus ? (
          <button
            type="button"
            className="topbar-focus"
            aria-pressed={focused}
            onClick={onToggleFocus}
          >
            <Icon name={focused ? 'restore' : 'expand'} />
            {focused ? '退出专注' : '专注编辑'}
          </button>
        ) : null}
      </div>
      <Dialog
        open={confirmingDelete}
        title="删除这段对话？"
        description="对话与其中的消息会从本机删除，无法恢复。"
        confirmLabel="删除"
        destructive
        onClose={() => setConfirmingDelete(false)}
        onConfirm={() => {
          setConfirmingDelete(false)
          if (conversation) void removeConversation(conversation.id)
        }}
      >
        <p className="dialog-note">{conversation?.title}</p>
      </Dialog>
    </header>
  )
}
