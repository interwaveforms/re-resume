/**
 * @file stylePresets.test
 * @description Style persistence never includes content. The editor must
 * round-trip the saved options through a real workspace and revision store.
 */

import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { createPreviewRoot } from '../../../../src/bootstrap/previewRoot'
import { MemoryStudioStore } from '../../../../src/infrastructure/workspace/StudioStore'
import { ApplicationServicesProvider } from '../../../../src/presentation/app/ApplicationServicesProvider'
import { AppearancePanel } from '../../../../src/presentation/features/resume/AppearancePanel'
import { useResumeStore } from '../../../../src/presentation/features/resume/resumeStore'
import {
  createStylePreset,
  loadStylePresets,
  saveStylePresets,
} from '../../../../src/presentation/features/resume/stylePresets'
import { aDocument } from '../../../support/resumeFixtures'
import { newResumeStudioRoot, seedResume } from '../../../support/resumeStudioRoot'

afterEach(() => {
  cleanup()
  useResumeStore.getState().detach()
})

describe('workspace styles', () => {
  it('stores only styles and rejects stale and cross-space writes', async () => {
    const store = new MemoryStudioStore()
    const first = { id: 'alpha', store }
    const second = { id: 'beta', store }
    const source = aDocument()
    const original = await loadStylePresets(first)
    const preset = createStylePreset(original, '  技术岗  ', source)
    const saved = await saveStylePresets(first, original, [preset])
    const row = await store.read('styles:alpha')
    expect(JSON.parse(row!.body)).toEqual({
      format: 1,
      items: [{ name: '技术岗', templateId: source.templateId, appearance: source.appearance, pageSetup: source.pageSetup }],
    })
    expect(await loadStylePresets(first)).toEqual(saved)
    expect((await loadStylePresets(second)).items).toHaveLength(0)
    await expect(saveStylePresets(second, original, [preset])).rejects.toThrow(/工作空间/)
    await expect(saveStylePresets(first, original, [])).rejects.toThrow()
    expect((await loadStylePresets(first)).items).toEqual([preset])
    expect(() => createStylePreset(saved, ' 技术岗 ', source)).toThrow(/已存在/)
    expect(() => createStylePreset(saved, ' ', source)).toThrow(/预设名称/)
    expect(() => createStylePreset(saved, '名'.repeat(41), source)).toThrow(/预设名称/)
  })

  it('rejects unsupported formats and invalid or content-bearing style data', async () => {
    const scope = { id: 'alpha', store: new MemoryStudioStore() }
    const collection = await loadStylePresets(scope)
    const item = createStylePreset(collection, '常用', aDocument())
    const invalid = [
      { format: 2, items: [item] },
      { format: 1, items: [{ ...item, templateId: 'unknown' }] },
      { format: 1, items: [{ ...item, pageSetup: { ...item.pageSetup, showPageNumber: 'yes' } }] },
      { format: 1, items: [{ ...item, appearance: { ...item.appearance, fontScale: 8 } }] },
      { format: 1, items: [{ ...item, sections: [] }] },
    ]
    for (const [version, payload] of invalid.entries()) {
      await scope.store.save('styles:alpha', version, JSON.stringify(payload))
      await expect(loadStylePresets(scope)).rejects.toThrow()
    }
  })

  it('saves and reapplies the displayed style without replacing built-in templates', async () => {
    const user = userEvent.setup({ delay: null })
    const studio = newResumeStudioRoot()
    await seedResume(studio, { title: '我的简历' })
    const root = { ...studio.root, workspace: createPreviewRoot().workspace! }
    useResumeStore.getState().attach(root)
    await useResumeStore.getState().loadInitial()
    const before = useResumeStore.getState().resume!
    render(
      <ApplicationServicesProvider createRoot={async () => root} resolveSnapshotPath={async () => 'test.hold'}>
        <AppearancePanel />
      </ApplicationServicesProvider>,
    )
    const gallery = await screen.findByRole('radiogroup', { name: '简历模板' })
    expect(within(gallery).getAllByRole('radio')).toHaveLength(12)
    const save = screen.getByRole('button', { name: '保存当前样式' })
    await waitFor(() => expect(save).toBeEnabled())
    await user.click(save)
    await user.type(screen.getByRole('textbox', { name: '预设名称' }), '默认投递')
    await user.click(screen.getByRole('button', { name: '保存预设' }))
    const preset = await screen.findByRole('combobox', { name: '样式预设' })
    expect(preset).toHaveTextContent('默认投递')
    await user.click(preset)
    expect(screen.getByRole('option', { name: '默认投递', selected: true })).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox', { name: '样式预设' })).toBeNull()
    expect(useResumeStore.getState().resume?.currentRevision).toBe(before.currentRevision)
    await act(async () => {
      await useResumeStore.getState().setPageSetup({ showPageNumber: !before.document.pageSetup.showPageNumber })
    })
    expect(useResumeStore.getState().resume?.document.pageSetup).not.toEqual(before.document.pageSetup)
    await user.click(screen.getByRole('button', { name: '应用样式' }))
    await waitFor(() => expect(useResumeStore.getState().resume?.document).toEqual(before.document))
    await user.click(screen.getByRole('button', { name: '移除预设' }))
    await user.click(screen.getByRole('button', { name: '移除' }))
    await waitFor(() => expect(screen.queryByRole('combobox', { name: '样式预设' })).toBeNull())
    expect((await loadStylePresets(root.workspace.session)).items).toHaveLength(0)
    expect(useResumeStore.getState().resume?.document).toEqual(before.document)
  })
})
