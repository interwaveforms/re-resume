/**
 * @file AppShell
 * @description The three-column workbench frame: the sidebar, the conversation
 * region with its header, and the right-hand dock. It owns the responsive
 * layout tier, the global shortcuts and the two overlays the window can show.
 *
 * Responsibilities:
 * - Compose the regions and hand them the layout tier
 * - Register the global shortcuts at one point
 * - Close the drawn-out dock on Escape below the compact breakpoint
 * - Keep the document in step with the operating system's colour scheme
 *
 * Constraints:
 * - No region imports another region's store state beyond what it must; the
 *   shell reads the stores directly, and the regions read their own slices.
 */

import { useEffect, useRef, useState } from 'react'
import { CommandPalette } from './CommandPalette'
import { useConversationStore } from '../features/conversation/stores/conversationStore'
import type { CSSProperties } from 'react'
import {
  clampUiScale,
  PANEL_WIDTH_MAX,
  PANEL_WIDTH_NARROW_MAX,
  PANEL_WIDTH_MIN,
  UI_SCALE_MAX,
  UI_SCALE_MIN,
  UI_SCALE_STEP,
} from '../../domain/settings/AppSettings'
import { ToastRegion } from './components/Toast'
import { requestInfoPanelClose, requestInfoSearchFocus } from '../features/info/panelBridge'

import { PanelDock } from './PanelDock'
import { SettingsOverlay } from './settings/SettingsOverlay'
import { useGlobalShortcuts } from './shortcuts'
import { Sidebar } from './Sidebar'
import { useSettingsStore } from './stores/settingsStore'
import { nextPanelMode, useShellStore } from './stores/shellStore'
import type { FocusDomain } from './stores/shellStore'
import { showToast } from './stores/toastStore'
import { applyAppearance } from './theme/applyAppearance'
import { canSplitPanels, useLayoutTier, useViewportWidth } from './useLayoutTier'
import { TopBar } from './TopBar'
import { WorkspaceIntegration } from './WorkspaceIntegration'
import { ConversationView } from '../features/conversation/ConversationView'

/** Below the wide breakpoint two panes would each fall under their minimum. */
const TWO_PANE_MIN_WIDTH = PANEL_WIDTH_MIN * 2

function focusRegion(domain: FocusDomain): void {
  useShellStore.getState().setFocusDomain(domain)
  const region = document.querySelector<HTMLElement>(`[data-region="${domain}"]`)
  region?.focus()
}

export function AppShell() {
  const tier = useLayoutTier()
  const viewportWidth = useViewportWidth()
  const collapsedPreference = useShellStore((state) => state.sidebarCollapsed)
  const rightPanel = useShellStore((state) => state.rightPanel)
  const rightWidth = useShellStore((state) => state.rightWidth)
  const setRightPanel = useShellStore((state) => state.setRightPanel)
  const settingsOpen = useShellStore((state) => state.settingsOpen)
  // The element that opened the dock, so closing it can give the keyboard back
  // to the control the reader used rather than dropping focus on the document.
  const panelReturnFocus = useRef<HTMLElement | null>(null)
  const pendingPanelFocus = useRef(false)
  const previousPanel = useRef(rightPanel)

  const [palette, setPalette] = useState<'commands' | 'history' | null>(null)
  const [expandedRail, setExpandedRail] = useState(false)
  const [focused, setFocused] = useState(false)
  const [activeTab, setActiveTab] = useState<'info' | 'resume'>('resume')
  if (rightPanel === 'none' && focused) setFocused(false)
  const collapsed = focused || (tier === 'compact' ? !expandedRail : collapsedPreference)
  const drawer = tier === 'compact' && !focused && rightPanel !== 'none'
  const toggleSidebar = (): void => {
    setFocused(false)
    if (tier === 'compact') setExpandedRail(collapsed)
    else useShellStore.getState().setSidebarCollapsed(!collapsed)
  }
  const toggleFocus = (): void => {
    if (rightPanel === 'none') setRightPanel('resume')
    setFocused(!focused)
  }
  const toggleDock = (): void => {
    const toggle = useShellStore.getState().togglePanelVisibility
    if (rightPanel === 'none') toggle()
    else requestInfoPanelClose(toggle)
  }
  const selectPanel = (panel: 'info' | 'resume', toggle = false): void => {
    const visible = rightPanel === panel || rightPanel === 'both'
    const next = tier === 'compact'
      ? toggle && rightPanel === panel ? 'none' : panel
      : visible && !toggle ? rightPanel : nextPanelMode(rightPanel, panel)
    const change = (): void => {
      setActiveTab(next === 'both' && canSplitPanels(viewportWidth) ? 'info' : panel)
      if (rightPanel !== next) setRightPanel(next)
    }
    if (next === 'none' || next === 'resume' || (next === 'both' && panel === 'resume' && !canSplitPanels(viewportWidth))) {
      requestInfoPanelClose(change)
    } else change()
  }
  const togglePanel = (panel: 'info' | 'resume'): void => selectPanel(panel, true)
  const focusInfoSearch = (): void => {
    selectPanel('info')
    requestInfoSearchFocus()
  }
  const showConversation = (open: () => void): void => {
    const reveal = (): void => {
      setFocused(false)
      if (tier === 'compact' && rightPanel !== 'none') setRightPanel('none')
      open()
      focusRegion('conversation')
    }
    if (tier === 'compact' && rightPanel !== 'none') requestInfoPanelClose(reveal)
    else reveal()
  }
  const newConversation = (): void => showConversation(useShellStore.getState().startNewConversation)

  // Returning an entry to the composer should reveal its chip without
  // disconnecting the conversation store during a focus-mode transition.
  useEffect(() => useConversationStore.subscribe((state, previous) => {
    if (state.composerFocusRequest === previous.composerFocusRequest) return
    setFocused(false)
    if (tier === 'compact' && useShellStore.getState().rightPanel !== 'none') {
      requestInfoPanelClose(() => setRightPanel('none'))
    }
  }), [tier, setRightPanel])

  const maximum = tier === 'wide' ? PANEL_WIDTH_MAX : PANEL_WIDTH_NARROW_MAX
  let renderedWidth = Math.min(rightWidth, maximum)
  if (tier === 'wide' && rightPanel === 'both' && canSplitPanels(viewportWidth)) {
    renderedWidth = Math.max(renderedWidth, TWO_PANE_MIN_WIDTH)
  }
  const shellStyle = { '--panel-right-width': `${renderedWidth}px` } as CSSProperties

  useGlobalShortcuts({
    newConversation,
    commands: () => setPalette('commands'),
    toggleSettings: () => {
      const shell = useShellStore.getState()
      if (shell.settingsOpen) shell.closeSettings()
      else shell.openSettings()
    },
    togglePanel: toggleDock,
    focusInfoSearch,
    focusDomain: (domain) => {
      if (domain === 'conversation' && focused) {
        useConversationStore.getState().requestComposerFocus()
      } else if (domain === 'panel' && rightPanel === 'none') {
        pendingPanelFocus.current = true
        toggleDock()
      } else focusRegion(domain)
    },
    adjustScale: (direction) => {
      const current = useSettingsStore.getState().settings.uiScale
      const next = clampUiScale(current + direction * UI_SCALE_STEP)
      if (next === current) {
        showToast(
          'info',
          direction === 1
            ? `已经是最大缩放 ${Math.round(UI_SCALE_MAX * 100)}%`
            : `已经是最小缩放 ${Math.round(UI_SCALE_MIN * 100)}%`,
        )
        return
      }
      useSettingsStore.getState().update({ uiScale: next })
    },
    resetScale: () => {
      const current = useSettingsStore.getState().settings.uiScale
      if (current === 1) {
        showToast('info', '界面缩放已经是 100%')
        return
      }
      useSettingsStore.getState().update({ uiScale: 1 })
      showToast('info', '界面缩放已恢复 100%')
    },
  })

  useEffect(() => {
    const previous = previousPanel.current
    previousPanel.current = rightPanel
    if (previous === 'none' && rightPanel !== 'none') {
      const active = document.activeElement
      panelReturnFocus.current = active instanceof HTMLElement ? active : null
      if (tier === 'compact' || pendingPanelFocus.current) focusRegion('panel')
      pendingPanelFocus.current = false
      return
    }
    if (previous === 'none' || rightPanel !== 'none') return
    const target = panelReturnFocus.current
    panelReturnFocus.current = null
    if (target !== null && target.isConnected) target.focus()
    else focusRegion('conversation')
  }, [rightPanel, tier])

  // The colour scheme can follow the operating system; a change there has to
  // reach the document even while nothing else about the settings changes.
  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const onSystemSchemeChange = (): void => {
      applyAppearance(useSettingsStore.getState().settings)
    }
    query.addEventListener('change', onSystemSchemeChange)
    return () => query.removeEventListener('change', onSystemSchemeChange)
  }, [])

  // Below the compact breakpoint the dock is drawn over the conversation, so
  // Escape has to take it back. Bubble phase: an overlay above the shell (a
  // dialog, the settings overlay, a popover) handles Escape first and marks
  // the event as handled.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      const shell = useShellStore.getState()
      if (shell.settingsOpen || document.querySelector('[aria-modal="true"]')) return
      if (focused) {
        event.preventDefault()
        setFocused(false)
        return
      }
      if (tier === 'compact' && shell.rightPanel !== 'none') {
        event.preventDefault()
        // The drawer may hold an unsaved information draft; closing it is the
        // panel's navigation, so it goes through the same guard as its own
        // close button.
        requestInfoPanelClose(() => shell.setRightPanel('none'))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [tier, focused])

  return (
    <div className="shell" data-layout={tier} data-editor-focus={focused} style={shellStyle}>
      <div className="shell-body" aria-hidden={settingsOpen || palette !== null || undefined}>
        <Sidebar
          collapsed={collapsed}
          onToggleSidebar={toggleSidebar}
          onTogglePanel={togglePanel}
          onNewConversation={newConversation}
          onConversation={showConversation}
          onSearch={() => setPalette('history')}
        />
        <WorkspaceIntegration />
        <main className="workspace">
          <TopBar
            collapsed={collapsed}
            focused={focused}
            onCommands={() => setPalette('commands')}
            onTogglePanel={togglePanel}
            onToggleFocus={toggleFocus}
          />
          <div className="workspace-body" data-drawer={drawer}>
            <section
              className="conversation region-focus"
              data-region="conversation"
              tabIndex={-1}
              aria-label="简历助手"
              aria-hidden={focused || undefined}
              inert={focused}
              onFocus={() => useShellStore.getState().setFocusDomain('conversation')}
            >
              <ConversationView />
            </section>
            {drawer ? (
              <div
                className="drawer-scrim"
                role="presentation"
                onMouseDown={() => requestInfoPanelClose(() => setRightPanel('none'))}
              />
            ) : null}
            <PanelDock tier={tier} focused={focused} activeTab={activeTab} onTabChange={setActiveTab} />
          </div>
        </main>
      </div>
      {palette ? (
        <CommandPalette
          historyOnly={palette === 'history'}
          focused={focused}
          collapsed={collapsed}
          onClose={() => setPalette(null)}
          onNewConversation={newConversation}
          onConversation={showConversation}
          onToggleFocus={toggleFocus}
          onToggleSidebar={toggleSidebar}
          onTogglePanel={toggleDock}
          onShow={selectPanel}
          onSearchInfo={focusInfoSearch}
        />
      ) : null}
      <SettingsOverlay />
      <ToastRegion />
    </div>
  )
}
