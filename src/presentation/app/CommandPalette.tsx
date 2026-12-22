/**
 * @file CommandPalette
 * @description Keyboard-first search across workbench commands and titles in
 * the current conversation store. A search never reads message bodies or starts
 * an operation; only an explicit selection dispatches to the owning feature.
 */

import { useEffect, useId, useRef, useState } from 'react'
import { useConversationStore } from '../features/conversation/stores/conversationStore'
import { openWorkspacePanel } from '../features/workspace/workspacePanel'
import { Icon } from './components/Icon'
import type { IconName } from './components/Icon'
import { primaryModifierLabel } from './components/Kbd'
import { useShellStore } from './stores/shellStore'
import { useFocusTrap } from './useFocusTrap'

interface Command {
  readonly label: string
  readonly icon: IconName
  readonly hint?: string
  readonly run: () => void
}

interface CommandPaletteProps {
  readonly historyOnly: boolean
  readonly focused: boolean
  readonly collapsed: boolean
  readonly onClose: (run?: () => void) => void
  readonly onNewConversation: () => void
  readonly onConversation: (open: () => void) => void
  readonly onToggleFocus: () => void
  readonly onToggleSidebar: () => void
  readonly onTogglePanel: () => void
  readonly onShow: (panel: 'info' | 'resume') => void
  readonly onSearchInfo: () => void
}

export function CommandPalette(props: CommandPaletteProps) {
  const { onClose, historyOnly } = props
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const listId = useId()
  const input = useRef<HTMLInputElement>(null)
  const panel = useFocusTrap<HTMLDivElement>({ active: true, onEscape: onClose })
  const conversations = useConversationStore((state) => state.conversations)
  const openConversation = useConversationStore((state) => state.openConversation)
  const settings = useShellStore((state) => state.openSettings)
  const dock = useShellStore((state) => state.rightPanel)
  const modifier = primaryModifierLabel()
  const commands: readonly Command[] = [
    { label: '新建对话', icon: 'plus', hint: `${modifier} N`, run: props.onNewConversation },
    { label: '身份与空间', icon: 'id-card', run: () => openWorkspacePanel('spaces') },
    { label: '岗位库', icon: 'briefcase', run: () => openWorkspacePanel('jobs') },
    { label: '素材与匹配', icon: 'layers', run: () => openWorkspacePanel('materials') },
    { label: '变更审阅', icon: 'review', run: () => openWorkspacePanel('review') },
    { label: '打开简历信息', icon: 'id-card', run: () => props.onShow('info') },
    { label: '打开简历创作', icon: 'pen', run: () => props.onShow('resume') },
    { label: '搜索简历信息', icon: 'search', hint: `${modifier} K`, run: props.onSearchInfo },
    { label: props.focused ? '退出专注' : '专注编辑', icon: props.focused ? 'restore' : 'expand', run: props.onToggleFocus },
    { label: props.collapsed ? '展开侧边栏' : '收起侧边栏', icon: 'panel-left', run: props.onToggleSidebar },
    { label: dock === 'none' ? '显示编辑面板' : '收起编辑面板', icon: 'file', hint: `${modifier} B`, run: props.onTogglePanel },
    { label: '模型服务设置', icon: 'plug', run: () => settings('model') },
    { label: '主题与外观设置', icon: 'palette', run: () => settings('appearance') },
    { label: '设置', icon: 'settings', hint: `${modifier} ,`, run: () => settings() },
  ]
  const needle = query.trim().toLowerCase()
  const matches = (title: string): boolean => title.toLowerCase().includes(needle)
  const results: Command[] = historyOnly ? [] : commands.filter(({ label }) => matches(label))
  for (const conversation of conversations) {
    if (!matches(conversation.title)) continue
    results.push({
      label: conversation.title,
      hint: '对话',
      icon: 'message-square',
      run: () => props.onConversation(() => {
        void openConversation(conversation.id)
      }),
    })
  }
  const selected = Math.min(index, results.length - 1)
  const optionId = (at: number): string => `${listId}-${at}`
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => {
    document.getElementById(`${listId}-${selected}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [listId, selected, query])

  const choose = (command: Command): void => onClose(command.run)
  const title = historyOnly ? '搜索对话' : '命令面板'
  return (
    <div className="dialog-scrim command-scrim" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <div ref={panel} role="dialog" className="dialog command-palette" aria-label={title} aria-modal="true" tabIndex={-1}>
        <div className="command-search">
          <Icon name="search" size={19} />
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={selected < 0 ? undefined : optionId(selected)}
            aria-label={historyOnly ? '搜索对话标题' : '搜索命令或对话'}
            placeholder={historyOnly ? '输入对话标题…' : '搜索命令或对话…'}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setIndex(0)
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || results.length === 0) return
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                const step = event.key === 'ArrowDown' ? 1 : -1
                setIndex((selected + step + results.length) % results.length)
              } else if (event.key === 'Enter') {
                event.preventDefault()
                const command = results[selected]
                if (command) choose(command)
              }
            }}
          />
          {query ? (
            <button
              type="button"
              className="command-clear"
              aria-label="清空搜索"
              onClick={() => {
                setQuery('')
                setIndex(0)
                input.current?.focus()
              }}
            >
              <Icon name="close" size={15} />
            </button>
          ) : null}
          <button type="button" className="kbd" aria-label="关闭" onClick={() => onClose()}>Esc</button>
        </div>
        <div className="command-list" id={listId} role="listbox" aria-label="搜索结果">
          {results.map((command, at) => (
            <div
              key={optionId(at)}
              className="command-option"
              role="option"
              id={optionId(at)}
              aria-selected={selected === at}
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => setIndex(at)}
              onClick={() => choose(command)}
            >
              <Icon name={command.icon} />
              <span>{command.label}</span>
              {command.hint ? <small>{command.hint}</small> : null}
            </div>
          ))}
        </div>
        {results.length === 0 ? <p role="status" className="command-empty">{needle ? '没有找到匹配项，试试其他关键词。' : '还没有对话记录。'}</p> : null}
        <div className="command-hint">
          <span>↑ ↓ 选择 · Enter 打开 · Esc 关闭</span>
          {results.length > 0 ? <span>{selected + 1} / {results.length}</span> : null}
        </div>
      </div>
    </div>
  )
}
