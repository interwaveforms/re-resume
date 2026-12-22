/** @file workspace.spec End-to-end proof for local creation before provider setup. */
import { expect, test } from '@playwright/test'
import { openPreview, openPanel } from './helpers'

test('collects a source, assembles a job-specific draft, and preserves the edit target', async ({
  page,
}) => {
  await openPreview(page)
  await page.getByRole('button', { name: '素材与匹配' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('经历名称').fill('渲染优化')
  await dialog.getByLabel('原始素材').fill('实现局部重绘和增量渲染。')
  await dialog.getByRole('button', { name: '保存到本机并拆分' }).click()
  await dialog.getByRole('button', { name: '确认入库', exact: true }).click()
  await expect(dialog.getByText(/已确认 · 可在简历信息中编辑/)).toBeVisible()
  await dialog.getByRole('button', { name: '岗位库', exact: true }).click()
  await dialog.getByLabel('职位').fill('图形开发工程师')
  await dialog.getByLabel('公司').fill('测试公司')
  await dialog.getByLabel('招聘原文').fill('熟悉局部重绘和增量渲染。')
  await dialog.getByRole('button', { name: '保存到岗位库' }).click()
  await expect(dialog.getByText(/相关经历：渲染优化/).first()).toBeVisible()
  await dialog.getByRole('button', { name: '本地组装草稿' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(
    page.getByRole('combobox', { name: '编辑目标' }).locator('option:checked'),
  ).toHaveText('图形开发工程师')
  await expect(
    page.getByRole('combobox', { name: '目标岗位' }).locator('option:checked'),
  ).toHaveText('图形开发工程师')
})

test('isolates a new identity and reopens the original workspace', async ({ page }) => {
  await openPreview(page)
  const nav = page.getByRole('button', { name: /身份与空间/ })
  const modal = page.getByRole('dialog')
  await nav.click()
  await modal.getByRole('button', { name: /新建身份/ }).click()
  await modal.getByLabel('身份名称').fill('另一身份')
  await modal.getByLabel('空间名称').fill('空白空间')
  await modal.getByRole('button', { name: '创建并切换' }).click()
  await expect(nav).toContainText('空白空间')
  await expect(page.locator('.conversation-row')).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: '编辑目标' }).locator('option')).toHaveCount(1)
  await nav.click()
  await modal.getByRole('button', { name: '个人求职' }).click()
  await expect(nav).toContainText('个人求职')
  await expect(page.locator('.conversation-row').first()).toBeVisible()
})

test('keeps manually named versions available after closing the panel', async ({ page }) => {
  await openPreview(page)
  await openPanel(page, 'resume')
  await page.getByRole('button', { name: '保存版本', exact: true }).click()
  await page.getByLabel('版本名称').fill('第一份校对稿')
  await page.getByRole('button', { name: '保存当前版本' }).click()
  await expect(page.getByRole('dialog', { name: '保存版本' })).toHaveCount(0)
  await page.getByRole('button', { name: '版本历史' }).click()
  await expect(page.getByRole('dialog').getByText('第一份校对稿')).toBeVisible()
})
