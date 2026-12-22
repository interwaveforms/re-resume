/**
 * @file AppShell.test
 * @description The three-column frame at both window widths: which regions are
 * visible, how the panel entries toggle the dock, and the global shortcuts that
 * move between them.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ApplicationServicesProvider } from '../../../src/presentation/app/ApplicationServicesProvider'
import { AppShell } from '../../../src/presentation/app/AppShell'
import { DEFAULT_APP_SETTINGS } from '../../../src/domain/settings/AppSettings'
import { useSettingsStore } from '../../../src/presentation/app/stores/settingsStore'
import { useShellStore } from '../../../src/presentation/app/stores/shellStore'
import { useConversationStore } from '../../../src/presentation/features/conversation/stores/conversationStore'
import { useProviderStore } from '../../../src/presentation/features/conversation/stores/providerStore'
import { useRunStore } from '../../../src/presentation/features/conversation/stores/runStore'
import { stubCompositionRoot } from '../../support/stubCompositionRoot'

function setWindowWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true })
  window.dispatchEvent(new Event('resize'))
}

function renderShell() {
  return render(
    <ApplicationServicesProvider
      createRoot={async () => stubCompositionRoot()}
      resolveSnapshotPath={async () => 'test.credentials.hold'}
    >
      <AppShell />
    </ApplicationServicesProvider>,
  )
}

/**
 * Render the shell and wait until the boot promise has settled, the session list
 * has been read and the most recent session is open. `findByRole` can observe the
 * committed DOM before those passive effects run, so a resize or shortcut
 * dispatched right after render would otherwise race the listener installation.
 */
async function renderShellReady(): Promise<ReturnType<typeof render>> {
  const result = renderShell()
  await screen.findByRole('heading', { name: '梳理我的实习经历' })
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
  })
  return result
}

function resetStores(): void {
  useSettingsStore.setState({ settings: DEFAULT_APP_SETTINGS, status: 'ready', error: null })
  useShellStore.setState({
    rightPanel: 'none',
    rightWidth: 400,
    sidebarCollapsed: false,
    settingsOpen: false,
    settingsSection: 'appearance',
    focusDomain: 'conversation',
    draftEpoch: 0,
    lastOpenPanel: 'resume',
  })
  useConversationStore.setState({
    conversations: [],
    groups: null,
    activeId: null,
    draft: false,
    messages: [],
    messagesStatus: 'idle',
    listStatus: 'idle',
    error: null,
    pendingUser: null,
    composer: { text: '', contexts: [], attachments: [] },
    contextsByMessage: {},
    contextEntries: {},
    enterIds: new Set<string>(),
    undoBusy: new Set<string>(),
    undone: new Set<string>(),
  })
  useProviderStore.setState({ providers: [], activeProviderId: null, status: 'idle', error: null })
  useRunStore.getState().reset()
}

beforeEach(() => {
  resetStores()
  setWindowWidth(1280)
})

afterEach(() => {
  act(() => setWindowWidth(1024))
})

describe('AppShell', () => {
  it('lays out the sidebar, conversation and header on a wide window', async () => {
    const { container } = await renderShellReady()

    const shell = container.querySelector('.shell')
    expect(shell).toHaveAttribute('data-layout', 'wide')
    expect(screen.getByRole('complementary', { name: '工作台侧边栏' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '梳理我的实习经历' })).toBeInTheDocument()
    // The stored sessions are grouped in the sidebar instead of the old empty slot.
    expect(screen.getByRole('region', { name: '置顶' })).toBeInTheDocument()
    expect(screen.getByText('为字节跳动前端岗位准备简历')).toBeInTheDocument()
  })

  it('opens the information panel from the sidebar and closes it again', async () => {
    const user = userEvent.setup({ delay: null })
    await renderShellReady()

    const entry = screen.getByRole('button', { name: /^简历信息$/ })
    await user.click(entry)

    expect(await screen.findByRole('heading', { name: '简历信息' })).toBeInTheDocument()
    expect(useShellStore.getState().rightPanel).toBe('info')

    await user.click(entry)
    expect(useShellStore.getState().rightPanel).toBe('none')
  })

  it('shows both panels side by side on a window wide enough to split', async () => {
    setWindowWidth(1600)
    const user = userEvent.setup({ delay: null })
    await renderShellReady()

    await user.click(screen.getByRole('button', { name: /^简历信息$/ }))
    await user.click(screen.getByRole('button', { name: /^简历创作$/ }))

    expect(await screen.findByRole('region', { name: '简历创作' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '简历信息' })).toBeInTheDocument()
    expect(useShellStore.getState().rightPanel).toBe('both')
    // The width edge and the divider between the panes are both separators.
    expect(screen.getAllByRole('separator')).toHaveLength(2)
  })

  it('supports the split divider limits and reset without changing the saved dock width', async () => {
    setWindowWidth(1600)
    const user = userEvent.setup({ delay: null })
    await renderShellReady()
    await user.click(screen.getByRole('button', { name: '简历创作' }))
    await user.click(screen.getByRole('button', { name: '简历信息' }))
    await user.click(screen.getByRole('button', { name: '专注编辑' }))
    const divider = screen.getByRole('separator', { name: '调整面板分栏' })
    fireEvent.keyDown(divider, { key: 'Home' })
    expect(divider.getAttribute('aria-valuenow')).toBe(divider.getAttribute('aria-valuemin'))
    fireEvent.keyDown(divider, { key: 'End' })
    expect(divider.getAttribute('aria-valuenow')).toBe(divider.getAttribute('aria-valuemax'))
    fireEvent.doubleClick(divider)
    expect(divider).toHaveAttribute('aria-valuenow', '50')
    expect(useShellStore.getState().rightWidth).toBe(400)
  })

  it('keeps one pane behind the tabs when both are requested below the split floor', async () => {
    const user = userEvent.setup({ delay: null })
    await renderShellReady()

    await user.click(screen.getByRole('button', { name: /^简历创作$/ }))
    await user.click(screen.getByRole('button', { name: /^简历信息$/ }))

    expect(useShellStore.getState().rightPanel).toBe('both')
    // 1280 leaves too little conversation beside two panes, so the dock keeps
    // one visible pane and switches between them with the tabs. The panel that
    // was just requested is the one in front.
    expect(screen.getByRole('tablist', { name: '面板切换' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: '简历信息' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.queryByRole('region', { name: '简历创作' })).toBeNull()
    expect(screen.queryByRole('region', { name: '简历信息' })).toBeNull()
  })

  it('opens and closes the settings overlay with the shortcut', async () => {
    await renderShellReady()

    fireEvent.keyDown(window, { key: ',', ctrlKey: true })
    const dialog = await screen.findByRole('dialog', { name: '设置' })
    expect(dialog).toBeInTheDocument()

    fireEvent.keyDown(window, { key: ',', ctrlKey: true })
    expect(useShellStore.getState().settingsOpen).toBe(false)
  })

  it('toggles the dock visibility with the shortcut', async () => {
    await renderShellReady()

    fireEvent.keyDown(window, { key: 'b', ctrlKey: true })
    expect(useShellStore.getState().rightPanel).toBe('resume')

    fireEvent.keyDown(window, { key: 'b', ctrlKey: true })
    expect(useShellStore.getState().rightPanel).toBe('none')
  })

  it('changes the interface scale with the shortcut and reports the ceiling', async () => {
    await renderShellReady()

    fireEvent.keyDown(window, { key: '+', ctrlKey: true })
    expect(useSettingsStore.getState().settings.uiScale).toBe(1.1)

    fireEvent.keyDown(window, { key: '0', ctrlKey: true })
    expect(useSettingsStore.getState().settings.uiScale).toBe(1)
  })

  it('starts a new draft and focuses the conversation region', async () => {
    const user = userEvent.setup({ delay: null })
    await renderShellReady()

    await user.click(screen.getByRole('button', { name: /^新建对话(?: |$)/ }))

    expect(useShellStore.getState().draftEpoch).toBe(1)
    // The draft replaces the stored transcript with the welcome region and puts
    // the caret where the first message will be typed.
    expect(await screen.findByRole('heading', { name: '从一段对话开始' })).toBeInTheDocument()
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '输入消息' })),
    )
  })

  it('collapses the sidebar and draws the dock over the conversation at 960px', async () => {
    setWindowWidth(960)
    const user = userEvent.setup({ delay: null })
    const { container } = await renderShellReady()

    expect(container.querySelector('.shell')).toHaveAttribute('data-layout', 'compact')
    // The labels are gone; the accessible names remain.
    expect(container.querySelector('.sidebar')).toHaveClass('sidebar-collapsed')
    expect(screen.getByRole('button', { name: /^简历信息$/ })).toBeInTheDocument()
    expect(screen.queryByText('简历创作')).toBeNull()

    await user.click(screen.getByRole('button', { name: /^简历创作$/ }))

    expect(container.querySelector('.drawer-scrim')).not.toBeNull()
    expect(await screen.findByRole('heading', { name: '简历创作' })).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(useShellStore.getState().rightPanel).toBe('none')
    expect(container.querySelector('.drawer-scrim')).toBeNull()
  })

  it('finds commands from the composer, supports arrow keys and respects IME composition', async () => {
    await renderShellReady()
    const input = screen.getByRole('textbox', { name: '输入消息' })
    input.focus()
    fireEvent.keyDown(input, { key: 'P', ctrlKey: true, shiftKey: true, isComposing: true })
    expect(screen.queryByRole('dialog', { name: '命令面板' })).toBeNull()
    fireEvent.keyDown(input, { key: 'P', ctrlKey: true, shiftKey: true })
    const query = await screen.findByRole('combobox', { name: '搜索命令或对话' })
    expect(query).toHaveFocus()
    fireEvent.change(query, { target: { value: '打开简历' } })
    fireEvent.keyDown(query, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: '打开简历创作' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(query, { key: 'Enter', isComposing: true })
    expect(useShellStore.getState().rightPanel).toBe('none')
    fireEvent.keyDown(query, { key: 'Enter' })
    expect(await screen.findByRole('heading', { name: '简历创作' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: '命令面板' })).toBeNull()
  })

  it('returns from editor focus with draft, rail and saved dock width intact', async () => {
    const user = userEvent.setup({ delay: null })
    await renderShellReady()
    const input = screen.getByRole('textbox', { name: '输入消息' })
    fireEvent.change(input, { target: { value: '不要清空这段草稿' } })
    await user.click(screen.getByRole('button', { name: '专注编辑' }))
    expect(screen.queryByRole('region', { name: '简历助手' })).toBeNull()
    expect(screen.queryByRole('separator', { name: '调整面板宽度' })).toBeNull()
    expect(await screen.findByRole('heading', { name: '简历创作' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByRole('textbox', { name: '输入消息' })).toHaveValue('不要清空这段草稿')
    expect(screen.getByRole('button', { name: '收起侧边栏' })).toBeInTheDocument()
    expect(screen.getByRole('separator', { name: '调整面板宽度' })).toHaveAttribute('aria-valuenow', '400')
  })

  it('lets a compact window expand the rail and search stored titles without changing preferences', async () => {
    setWindowWidth(960)
    const user = userEvent.setup({ delay: null })
    await renderShellReady()
    await user.click(screen.getByRole('button', { name: '展开侧边栏' }))
    expect(screen.getByText('简历创作')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '收起侧边栏' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: '展开侧边栏' })).toHaveFocus()
    expect(useShellStore.getState().sidebarCollapsed).toBe(false)
    const search = screen.getByRole('button', { name: '搜索对话' })
    await user.click(search)
    const query = screen.getByRole('combobox', { name: '搜索对话标题' })
    fireEvent.change(query, { target: { value: '无匹配的标题' } })
    expect(screen.getByText(/没有找到匹配项/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '清空搜索' }))
    expect(query).toHaveValue('')
    expect(query).toHaveFocus()
    expect(screen.getByRole('option', { name: /字节跳动/ })).toBeInTheDocument()
    fireEvent.keyDown(query, { key: 'Escape' })
    expect(search).toHaveFocus()
    await user.click(search)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '字节跳动' } })
    await user.click(screen.getByRole('option', { name: /字节跳动/ }))
    expect(await screen.findByRole('heading', { name: '为字节跳动前端岗位准备简历' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '简历助手' })).toHaveFocus()
  })

  it('reserves reading space when the window narrows and restores the preferred dock width', async () => {
    const user = userEvent.setup({ delay: null })
    await renderShellReady()
    await user.click(screen.getByRole('button', { name: '简历信息' }))
    const edge = screen.getByRole('separator', { name: '调整面板宽度' })
    act(() => setWindowWidth(1600))
    fireEvent.keyDown(edge, { key: 'End' })
    const savedWidth = useShellStore.getState().rightWidth
    act(() => setWindowWidth(1240))
    const clamped = Number(edge.getAttribute('aria-valuenow'))
    expect(clamped).toBeLessThan(savedWidth)
    expect(clamped).toBe(Number(edge.getAttribute('aria-valuemax')))
    expect(useShellStore.getState().rightWidth).toBe(savedWidth)
    act(() => setWindowWidth(1600))
    expect(edge).toHaveAttribute('aria-valuenow', String(savedWidth))
  })

  it('changes the layout tier when the window is resized', async () => {
    const { container } = await renderShellReady()
    expect(container.querySelector('.shell')).toHaveAttribute('data-layout', 'wide')

    act(() => setWindowWidth(960))

    await waitFor(
      () => expect(container.querySelector('.shell')).toHaveAttribute('data-layout', 'compact'),
      { timeout: 3000 },
    )
  })

  it('keeps the information search and its value when opening and closing a sibling pane', async () => {
    setWindowWidth(1600)
    await renderShellReady()
    const user = userEvent.setup({ delay: null })
    await user.click(screen.getByRole('button', { name: '简历信息' }))
    const search = await screen.findByRole('textbox', { name: '搜索个人信息' })
    await user.type(search, '姓名')
    await user.click(screen.getByRole('button', { name: '简历创作' }))
    expect(screen.getByRole('textbox', { name: '搜索个人信息' })).toHaveValue('姓名')
    await user.click(screen.getByRole('button', { name: '关闭简历创作' }))
    expect(screen.getByRole('textbox', { name: '搜索个人信息' })).toHaveValue('姓名')
  })

  it('does not steal focus back from the composer when a compact drawer returns context', async () => {
    setWindowWidth(960)
    const user = userEvent.setup({ delay: null })
    await renderShellReady()
    await user.click(screen.getByRole('button', { name: '简历信息' }))
    await screen.findByRole('textbox', { name: '搜索个人信息' })
    act(() => useConversationStore.getState().requestComposerFocus())
    expect(useShellStore.getState().rightPanel).toBe('none')
    expect(screen.getByRole('textbox', { name: '输入消息' })).toHaveFocus()
  })

  it('restores compact drawer focus and supports keyboard-only dock resizing', async () => {
    await renderShellReady()
    const user = userEvent.setup({ delay: null })
    fireEvent.keyDown(window, { key: '3', ctrlKey: true })
    expect(screen.getByRole('complementary', { name: '右侧面板' })).toHaveFocus()
    const edge = screen.getByRole('separator', { name: '调整面板宽度' })
    fireEvent.keyDown(edge, { key: 'ArrowLeft' })
    expect(useShellStore.getState().rightWidth).toBe(416)
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true })
    act(() => setWindowWidth(960))
    const opener = screen.getByRole('button', { name: '简历信息' })
    await user.click(opener)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(opener).toHaveFocus()
    expect(useShellStore.getState().rightWidth).toBe(416)
  })

  it('opens the model section from the set-up entry when no service is configured', async () => {
    const user = userEvent.setup({ delay: null })
    await renderShellReady()

    // The model control, the composer hint and the welcome action all lead to the
    // same section; any of them is the setup path.
    await user.click((await screen.findAllByRole('button', { name: /配置模型服务/ }))[0] as HTMLElement)

    const dialog = await screen.findByRole('dialog', { name: '设置' })
    expect(within(dialog).getByRole('heading', { name: '模型服务' })).toBeInTheDocument()
  })
})
