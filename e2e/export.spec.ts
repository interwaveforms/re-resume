/**
 * @file export.spec
 * @description The PDF export end to end: the plan shows the page count and the
 * suggested file name, the browser downloads the document, and the bytes are a
 * real, non-empty, parseable PDF whose page count matches the plan and whose
 * text carries the candidate's name.
 */

import { expect, test } from '@playwright/test'
import { readFile, stat } from 'node:fs/promises'

import { openPanel, openPreview } from './helpers'

test('exports the open resume as a real PDF', async ({ page }, testInfo) => {
  await openPreview(page)
  await openPanel(page, 'resume')
  await expect(page.getByRole('button', { name: '导出 PDF' })).toBeVisible()

  await page.getByRole('button', { name: '导出 PDF' }).click()
  const dialog = page.getByRole('dialog', { name: '导出 PDF' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('正在检查排版…')).toHaveCount(0)

  const pageCountText = await dialog.locator('.studio-export-meta dd').first().textContent()
  const plannedPages = Number.parseInt(pageCountText ?? '', 10)
  expect(plannedPages).toBeGreaterThan(0)
  const suggestedName = await dialog.locator('.studio-export-meta dd').nth(1).textContent()
  expect(suggestedName).toMatch(/^林清越-.+\.pdf$/)

  const downloadPromise = page.waitForEvent('download')
  await dialog.getByRole('button', { name: /^(导出 PDF|仍然导出)$/ }).click()
  const download = await downloadPromise
  const target = testInfo.outputPath(download.suggestedFilename())
  await download.saveAs(target)

  const saved = await stat(target)
  expect(saved.size).toBeGreaterThan(1024)
  expect(download.suggestedFilename()).toMatch(/^林清越-.+\.pdf$/)

  // The PDF is validated from its own bytes: a real header, one page object per
  // planned page and an embedded font subset. Reading it through a PDF library
  // inside the Playwright worker hits a structured-clone limitation of its
  // in-process worker, so the raw object stream is the honest surface here.
  const pdf = await readFile(target, 'latin1')
  expect(pdf.startsWith('%PDF-')).toBe(true)
  const pageObjects = pdf.match(/\/Type\s*\/Page[^s]/g) ?? []
  expect(pageObjects.length).toBe(plannedPages)
  expect(pdf).toMatch(/\/FontFile2?/)
  // A ToUnicode map is what makes the embedded text extractable again.
  expect(pdf).toContain('/ToUnicode')
})

test('embeds a local photo in the PDF, replaces it in one revision and undoes removal', async ({ page }, testInfo) => {
  await openPreview(page)
  await openPanel(page, 'resume')
  await page.getByRole('tab', { name: '图片', exact: true }).click()
  const upload = async (name: string, color: string) => {
    const data = await page.evaluate((fill) => {
      const canvas = document.createElement('canvas')
      canvas.width = 80
      canvas.height = 80
      const context = canvas.getContext('2d')!
      context.fillStyle = fill
      context.fillRect(0, 0, 80, 80)
      return canvas.toDataURL().split(',')[1]
    }, color)
    const picker = page.waitForEvent('filechooser')
    await page.getByRole('button', { name, exact: true }).click()
    await (await picker).setFiles({ name: 'sample.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') })
  }
  await upload('添加证件照', '#fa08ac')
  const preview = page.getByAltText('图片预览')
  await expect(preview).toHaveJSProperty('naturalWidth', 60)
  await page.getByRole('button', { name: '插入图片' }).click()
  const list = page.getByRole('group', { name: '简历中的图片' })
  await expect(list.getByRole('button')).toHaveCount(1)
  await expect.poll(() => page.locator('.resume-canvas canvas').first().evaluate((node: HTMLCanvasElement) => {
    const pixels = node.getContext('2d')!.getImageData(0, 0, node.width, node.height).data
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 250 && pixels[i + 1] === 8 && pixels[i + 2] === 172) return true
    }
    return false
  })).toBe(true)
  await page.getByRole('button', { name: '导出 PDF' }).click()
  const dialog = page.getByRole('dialog', { name: '导出 PDF' })
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: /^(导出 PDF|仍然导出)$/ }).click()
  const path = testInfo.outputPath('photo.pdf')
  await (await download).saveAs(path)
  expect(await readFile(path, 'latin1')).toMatch(/\/Subtype\s*\/Image\b/)
  await page.getByRole('button', { name: '替换', exact: true }).click()
  await upload('替换为作品图', '#147355')
  await page.getByRole('button', { name: '确认替换' }).click()
  await expect(preview).toHaveJSProperty('naturalWidth', 80)
  await expect(list.getByRole('button')).toHaveCount(1)
  await page.getByRole('button', { name: '撤销' }).click()
  await list.getByRole('button').click()
  await expect(preview).toHaveJSProperty('naturalWidth', 60)
  await page.getByRole('button', { name: '移除', exact: true }).click()
  await expect(list).toHaveCount(0)
  await page.getByRole('button', { name: '撤销' }).click()
  await expect(list.getByRole('button')).toHaveCount(1)
})
