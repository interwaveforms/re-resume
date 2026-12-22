/** @file ProfilePackage.test Both downloads and the restore guard use only memory doubles. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { createPreviewRoot } from '../../../src/bootstrap/previewRoot'
import { ApplicationServicesProvider } from '../../../src/presentation/app/ApplicationServicesProvider'
import { DataSection } from '../../../src/presentation/app/settings/DataSection'
import { backupDocument, tablesWithRows } from '../../support/backupFixtures'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mount(canManageData: boolean) {
  const preview = createPreviewRoot()
  const full = backupDocument(tablesWithRows({ app_settings: [{ id: 'default', settings_json: 'local-settings' }] }))
  const backup = {
    ...preview.backup, canManageData, exportDocument: vi.fn(async () => full),
    inspectDocument: vi.fn(preview.backup.inspectDocument), importDocument: vi.fn(preview.backup.importDocument),
  }
  const root = { ...preview, backup }
  render(
    <ApplicationServicesProvider createRoot={async () => root} resolveSnapshotPath={async () => '/memory'}>
      <DataSection appInfo={root.appInfo} />
    </ApplicationServicesProvider>,
  )
  return backup
}

it('downloads a distinct profile package and never offers to restore it as a full backup', async () => {
  const user = userEvent.setup({ delay: null })
  const downloads: File[] = []
  const blobs = new Map<string, Blob>()
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL(value: Blob | MediaSource) {
      if (!(value instanceof Blob)) throw new Error('Expected a JSON blob')
      const url = `blob:archive-${blobs.size}`
      blobs.set(url, value)
      return url
    }
    static override revokeObjectURL(url: string) {
      blobs.delete(url)
    }
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.href)!
    downloads.push(new File([blob], this.download, { type: blob.type }))
  })
  const backup = mount(true)
  const button = await screen.findByRole('button', { name: '导出当前身份资料包' })
  expect(backup.exportDocument).not.toHaveBeenCalled()
  await user.click(button)
  expect(downloads[0]?.name).toMatch(/^re-resume-profile-.*\.json$/u)
  const archive = downloads[0]!
  expect(await archive.text()).not.toContain('local-settings')
  await user.upload(screen.getByLabelText('选择备份文件'), archive)
  expect(await screen.findByText(/请选择完整备份文件/u)).toBeInTheDocument()
  expect(backup.inspectDocument).not.toHaveBeenCalled()
  expect(backup.importDocument).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '导出备份' }))
  expect(downloads[1]?.name).toMatch(/^re-resume-backup-.*\.json$/u)
  expect(await downloads[1]?.text()).toContain('local-settings')
})

it('keeps file operations disabled in the browser preview', async () => {
  mount(false)
  expect(await screen.findByRole('button', { name: '导出当前身份资料包' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '导出备份' })).toBeDisabled()
})
