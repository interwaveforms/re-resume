/**
 * @file photoRaster
 * @description Prepare a local still image for preview and export. Drawing into
 * a bounded canvas bakes in the browser's EXIF orientation, removes metadata and
 * yields PNG or JPEG bytes. Nothing is persisted during preparation.
 */

import { MAX_ATTACHMENT_BYTE_SIZE } from '../../../domain/conversation/Attachment'

export const PHOTO_MIMES = ['image/jpeg', 'image/png', 'image/webp']
export const PHOTO_LIMIT_MB = MAX_ATTACHMENT_BYTE_SIZE / (1024 * 1024)
export type PhotoPurpose = 'portrait' | 'portfolio' | 'qr'

export interface PreparedPhoto {
  readonly purpose: PhotoPurpose
  readonly file: Blob
  readonly ratio: number
}

/** Limit RGBA pixels so even an incompressible PNG stays below the attachment cap. */
const MAX_EDGE = 1080

export function photoRaster(purpose: PhotoPurpose, width: number, height: number) {
  if (width <= 0 || height <= 0 || width * height > 32_000_000) {
    throw new Error('请将图片缩小至 3200 万像素以内。')
  }
  if (purpose === 'portfolio' && Math.max(width / height, height / width) > 20) {
    throw new Error('作品图过长，请裁剪或分成多张插入。')
  }
  if (purpose === 'portrait') {
    const unit = Math.max(1, Math.floor(Math.min(width / 3, height / 4, MAX_EDGE / 4)))
    const scale = Math.max(3 * unit / width, 4 * unit / height)
    return { width: unit * 3, height: unit * 4, drawWidth: Math.round(width * scale), drawHeight: Math.round(height * scale) }
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height))
  const drawWidth = Math.max(1, Math.round(width * scale))
  const drawHeight = Math.max(1, Math.round(height * scale))
  const side = Math.max(drawWidth, drawHeight)
  return {
    width: purpose === 'qr' ? side : drawWidth,
    height: purpose === 'qr' ? side : drawHeight,
    drawWidth, drawHeight,
  }
}

export async function preparePhoto(file: File, purpose: PhotoPurpose): Promise<PreparedPhoto> {
  if (!PHOTO_MIMES.includes(file.type)) throw new Error('仅支持 JPG、PNG 和 WebP 图片。')
  if (!file.size || file.size > MAX_ATTACHMENT_BYTE_SIZE) {
    throw new Error(`请选择不为空且不超过 ${PHOTO_LIMIT_MB} MB 的图片。`)
  }
  const url = URL.createObjectURL(file)
  const canvas = document.createElement('canvas')
  try {
    const image = new Image()
    image.src = url
    try {
      await image.decode()
    } catch (cause) {
      throw new Error('图片无法读取，请检查文件或换一张。', { cause })
    }
    const { width, height, drawWidth, drawHeight } = photoRaster(purpose, image.naturalWidth, image.naturalHeight)
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('当前窗口无法处理图片，请重新打开后再试。')
    if (purpose === 'qr') {
      // Keep every module and the quiet zone, including on transparent backgrounds.
      context.fillStyle = '#fff'
      context.fillRect(0, 0, width, height)
    }
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, Math.floor((width - drawWidth) / 2), Math.floor((height - drawHeight) / 2), drawWidth, drawHeight)
    const type = purpose !== 'qr' && file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png'
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.93))
    if (!blob?.size || blob.size > MAX_ATTACHMENT_BYTE_SIZE) throw new Error('图片转换失败，请缩小图片后再试。')
    return { file: blob, ratio: width / height, purpose }
  } finally {
    URL.revokeObjectURL(url)
    canvas.width = canvas.height = 0
  }
}
