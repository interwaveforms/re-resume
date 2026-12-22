/**
 * @file renderDocx
 * @description Package the already materialized paragraphs and embedded images
 * as WordprocessingML. Word owns pagination and text reflow; absolute blocks
 * become inline content after the flow. No external relationships or file I/O.
 */

import { strToU8, zipSync } from 'fflate'
import { ACCENT_HEX } from '../../domain/resume/Decoration'
import { pageHeight, pageWidth } from '../../domain/resume/PageSetup'
import type { StyledParagraph } from '../../domain/resume/Layout'
import type { PdfExportInput } from '../../domain/resume/ports/ResumePdfExporter'
import { base64ToBytes } from '../../domain/shared/base64'

const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const relationships = 'http://schemas.openxmlformats.org/package/2006/relationships'
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006'
const twips = (points: number): number => Math.round(points * 20)

/** XML 1.0 excludes unpaired surrogates and most control characters. */
function encodedText(value: string): string {
  return value.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
    .replace(/\r\n?|\n/gu, '</w:t><w:br/><w:t xml:space="preserve">')
    .replace(/\t/gu, '</w:t><w:tab/><w:t xml:space="preserve">')
}

function paragraph(item: StyledParagraph, headingColor: string | null): string {
  const { style, bullet, text, spaceBefore } = item
  const heading = headingColor === null ? '' : `<w:color w:val="${headingColor}"/>`
  const spacing = `<w:spacing w:before="${twips(spaceBefore)}" w:after="0" w:line="${Math.round(style.lineHeight * 240)}" w:lineRule="auto"/>`
  const indent = bullet ? '<w:ind w:left="300" w:hanging="300"/>' : ''
  const size = Math.round(style.fontSize * 2)
  return `<w:p><w:pPr>${headingColor ? '<w:keepNext/>' : ''}${spacing}${indent}</w:pPr>` +
    '<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei"/>' +
    `${style.fontWeight >= 600 ? '<w:b/>' : ''}${heading}<w:sz w:val="${size}"/></w:rPr>` +
    `<w:t xml:space="preserve">${bullet ? '• ' : ''}${encodedText(text)}</w:t></w:r></w:p>`
}

function imageRun(id: number, width: number, height: number): string {
  const extent = `cx="${Math.round(width * 12700)}" cy="${Math.round(height * 12700)}"`
  return '<w:p><w:r><w:drawing><wp:inline>' +
    `<wp:extent ${extent}/><wp:docPr id="${id}" name="Image ${id}"/>` +
    `<a:graphic><a:graphicData uri="${drawing}/picture"><pic:pic>` +
    `<pic:nvPicPr><pic:cNvPr id="${id}" name="Image ${id}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="image${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${extent}/></a:xfrm>` +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>' +
    '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
}

export function renderDocx({ blocks, appearance, images, page }: PdfExportInput): Uint8Array {
  const files: Record<string, Uint8Array> = {}
  const links: string[] = []
  const types = new Set<string>()
  const accent = ACCENT_HEX[appearance.accentColor].slice(1)
  const body = blocks.map((block) => {
    if (block.role === 'divider') {
      return `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:color="${accent}"/></w:pBdr></w:pPr></w:p>`
    }
    if (block.role === 'image') {
      const src = block.image && images.get(block.image.attachmentId)
      const format = src && /^data:image\/(png|jpeg|gif|webp);base64,/iu.exec(src)?.[1]?.toLowerCase()
      if (!block.image || !src || !format) return '<w:p><w:r><w:t>【图片缺失】</w:t></w:r></w:p>'
      const id = links.length + 1
      const path = `media/image${id}.${format}`
      types.add(`<Default Extension="${format}" ContentType="image/${format}"/>`)
      files[`word/${path}`] = base64ToBytes(src.slice(src.indexOf(',') + 1))
      links.push(`<Relationship Id="image${id}" Type="${office}/image" Target="${path}"/>`)
      return imageRun(id, block.image.width, block.image.height)
    }
    return block.paragraphs.map((item) => paragraph(item, block.role === 'sectionHeader' ? accent : null)).join('')
  }).join('')
  if (page.showPageNumber) {
    links.push(`<Relationship Id="footer" Type="${office}/footer" Target="footer1.xml"/>`)
    types.add('<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>')
    files['word/footer1.xml'] = strToU8(`${declaration}<w:ftr xmlns:w="${word}"><w:p>` +
      '<w:pPr><w:jc w:val="center"/></w:pPr><w:fldSimple w:instr="PAGE"/></w:p></w:ftr>')
  }
  const footer = page.showPageNumber ? '<w:footerReference w:type="default" r:id="footer"/>' : ''
  const section = `<w:sectPr>${footer}<w:pgSz w:w="${twips(pageWidth(page))}" w:h="${twips(pageHeight(page))}"/>` +
    `<w:pgMar w:top="${twips(page.marginTop)}" w:right="${twips(page.marginRight)}" ` +
    `w:bottom="${twips(page.marginBottom)}" w:left="${twips(page.marginLeft)}" ` +
    'w:header="240" w:footer="240" w:gutter="0"/></w:sectPr>'
  files['word/document.xml'] = strToU8(`${declaration}<w:document xmlns:w="${word}" xmlns:r="${office}" ` +
    `xmlns:a="${drawing}/main" xmlns:wp="${drawing}/wordprocessingDrawing" xmlns:pic="${drawing}/picture">` +
    `<w:body>${body}${section}</w:body></w:document>`)
  files['word/_rels/document.xml.rels'] = strToU8(`${declaration}<Relationships xmlns="${relationships}">${links.join('')}</Relationships>`)
  files['_rels/.rels'] = strToU8(`${declaration}<Relationships xmlns="${relationships}">` +
    `<Relationship Id="document" Type="${office}/officeDocument" Target="word/document.xml"/></Relationships>`)
  files['[Content_Types].xml'] = strToU8(`${declaration}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    `${[...types].join('')}</Types>`)
  // Stable ZIP timestamps let repeated downloads share one binary in the archive.
  return zipSync(files, { level: 1, mtime: new Date(2000, 0, 1) })
}
