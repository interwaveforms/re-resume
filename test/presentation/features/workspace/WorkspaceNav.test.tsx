/**
 * @file WorkspaceNav.test
 * @description The workspace and its select menus are separate portals.
 * The first Escape belongs to the menu, the next one to the workspace.
 */

import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import { createPreviewRoot } from '../../../../src/bootstrap/previewRoot'
import { ApplicationServicesProvider } from '../../../../src/presentation/app/ApplicationServicesProvider'
import { WorkspaceNav } from '../../../../src/presentation/features/workspace/WorkspaceNav'
import { ContextBar } from '../../../../src/presentation/features/workspace/ContextBar'
import { useWorkspacePanel } from '../../../../src/presentation/features/workspace/workspacePanel'

afterEach(() => {
  cleanup()
  useWorkspacePanel.setState({ tab: null, focuses: {} })
})

it('keeps the job comparison menu inside the workspace keyboard flow', async () => {
  const user = userEvent.setup({ delay: null })
  const root = createPreviewRoot()
  const job = await root.workspace!.saveJob('界面工程师', '开发应用界面', '示例公司')
  render(
    <ApplicationServicesProvider createRoot={async () => root} resolveSnapshotPath={async () => 'test.hold'}>
      <WorkspaceNav collapsed={false} />
      <ContextBar />
    </ApplicationServicesProvider>,
  )
  const target = await screen.findByRole('combobox', { name: '目标岗位' })
  await user.click(target)
  await user.click(await screen.findByRole('option', { name: '界面工程师' }))
  expect(useWorkspacePanel.getState().focuses.new?.job).toBe(job.id)
  const opener = screen.getByRole('button', { name: '岗位库' })
  await user.click(opener)
  const panel = await screen.findByRole('dialog', { name: '岗位库' })
  const compare = await within(panel).findByRole('combobox', { name: '选择对照简历' })
  await user.click(compare)
  await user.click(screen.getByRole('option', { selected: true }))
  expect(panel).toBeVisible()
  expect(compare).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('listbox', { name: '选择对照简历' })).toBeVisible()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(compare).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(panel).not.toBeInTheDocument()
  expect(opener).toHaveFocus()
  await user.click(target)
  await user.click(screen.getByRole('option', { name: '通用简历' }))
  expect(useWorkspacePanel.getState().focuses.new?.job).toBeNull()
})
