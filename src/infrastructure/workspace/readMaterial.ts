/**
 * @file readMaterial
 * @description Extract text from a user-selected local source. No document is uploaded.
 * DOCX imports read the main body only; scans need explicit vision consent in chat.
 */
export async function readMaterial(file: File): Promise<string> {
  if (file.size > 12 * 1024 * 1024) throw new Error('单份材料不能超过 12 MB。')
  const format = file.name.split('.').pop()?.toLowerCase()
  if (format === 'pdf') {
    const { extractText } = await import('unpdf')
    const output = await extractText(new Uint8Array(await file.arrayBuffer()), { mergePages: true })
    if (!output.text.trim())
      throw new Error('没有可提取的文字。扫描件可在对话中选择图片，并确认发送给视觉模型。')
    return output.text
  }
  if (format === 'docx') {
    const { unzipSync, strFromU8 } = await import('fflate')
    const main = 'word/document.xml'
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter: (entry) => entry.name === main && entry.originalSize <= 8000000,
    })
    const data = files[main]
    if (!data) throw new Error('未找到可读取的 Word 正文，或解压后超过 8 MB。')
    const xml = new DOMParser().parseFromString(strFromU8(data), 'application/xml')
    if (xml.querySelector('parsererror')) throw new Error('Word 文件格式损坏。')
    return Array.from(xml.getElementsByTagNameNS('*', 'p'), (p) => p.textContent ?? '').join('\n')
  }
  if (format === 'md' || format === 'txt') return file.text()
  throw new Error('支持 PDF、DOCX、Markdown 与纯文本文件。')
}
