/**
 * @file usePhotoImage
 * @description Konva and the photo inspector share decoded local images while
 * mounted. The cache is scoped to a studio's file access, not a global id; the
 * last consumer drops the entry and revokes its object URL even on a late read.
 */

import { useEffect, useState } from 'react'
import type { AttachmentId } from '../../../domain/shared/branded-id'
import { useResumeStore, type ResumeStudioServices } from './resumeStore'

type Files = NonNullable<ResumeStudioServices['attachments']>
type Source = AttachmentId | Blob
interface ImageEntry {
  readonly ready: Promise<HTMLImageElement | null>
  users: number
}

const caches = new WeakMap<Files, Map<Source, ImageEntry>>()

async function decode(files: Files, source: Source): Promise<HTMLImageElement> {
  const blob = typeof source === 'string'
    ? new Blob([await files.readAttachmentBytes(source) as BlobPart])
    : source
  const image = new Image()
  image.src = URL.createObjectURL(blob)
  try {
    await image.decode()
    return image
  } catch (cause) {
    URL.revokeObjectURL(image.src)
    throw cause
  }
}

interface LoadedPhoto {
  readonly files: Files
  readonly source: Source
  readonly image: HTMLImageElement | null
}

/** Undefined means loading; null means missing or unreadable. */
export function usePhotoImage(source: Source | null): HTMLImageElement | null | undefined {
  const files = useResumeStore((state) => state.services?.attachments)
  const [loaded, setLoaded] = useState<LoadedPhoto | null>(null)
  useEffect(() => {
    if (!files || !source) return
    const cache = caches.get(files) ?? new Map<Source, ImageEntry>()
    caches.set(files, cache)
    const entry = cache.get(source) ?? { ready: decode(files, source).catch(() => null), users: 0 }
    cache.set(source, entry)
    entry.users++
    let active = true
    void entry.ready.then((image) => {
      if (active) setLoaded({ files, source, image })
    })
    return () => {
      active = false
      if (--entry.users > 0) return
      cache.delete(source)
      void entry.ready.then((image) => {
        if (image) URL.revokeObjectURL(image.src)
      })
    }
  }, [files, source])
  if (!files || !source) return null
  return loaded?.source === source && loaded.files === files ? loaded.image : undefined
}
