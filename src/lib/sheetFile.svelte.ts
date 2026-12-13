import { today } from './date'
import { settings } from './settings.svelte'
import { photoJpeg } from './share'
import type { Tasting, Wine } from './types'
import { pdfName, sheetPdf, wineSheet, type Sheet } from './winePdf'

/** How long the sheet must stay unchanged before its PDF is built. */
export const SHEET_DEBOUNCE_MS = 300

interface Spec {
  sheet: Sheet
  photoId: string | undefined
  name: string
}

/**
 * The PDF sheet of a wine, built ahead of a share: iOS only lets share() run in the tap's own
 * task, so the file must exist before the tap. The file is dropped as soon as anything the
 * sheet shows changes, and rebuilt after SHEET_DEBOUNCE_MS; builds for an older sheet are dropped.
 */
export function useSheetFile(source: () => { wine: Wine; tastings: Tasting[] } | undefined): {
  readonly file: File | null
  /** Builds the current sheet now, or joins the build in flight; rejects without a wine. */
  build(): Promise<File>
} {
  let file = $state.raw<File | null>(null)
  let start: (() => Promise<File>) | null = null
  // The sheet is dated, so a new day rebuilds it.
  let day = $state(today())
  $effect(() => {
    const midnight = new Date(`${day}T00:00`)
    midnight.setDate(midnight.getDate() + 1)
    const refresh = () => (day = today())
    // A second late, so a timer firing early still sees the new day.
    const timer = setTimeout(refresh, midnight.getTime() - Date.now() + 1000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  })

  // A string, so changes that leave the sheet as it was do not rebuild it.
  const key = $derived.by(() => {
    const s = source()
    if (!s) return null
    const spec: Spec = {
      sheet: wineSheet(s.wine, s.tastings, settings.tempUnit, new Date(`${day}T12:00`)),
      photoId: s.wine.photoIds[0],
      name: pdfName(s.wine),
    }
    return JSON.stringify(spec)
  })

  $effect(() => {
    if (!key) return
    const { sheet, photoId, name }: Spec = JSON.parse(key)
    let stale = false
    let build: Promise<File> | null = null
    start = () =>
      (build ??= photoJpeg(photoId)
        .then((photo) => {
          const made = new File([sheetPdf(sheet, photo)], name, { type: 'application/pdf' })
          if (!stale) file = made
          return made
        })
        .catch((e: unknown) => {
          build = null
          throw e
        }))
    // A failed build is retried, and reported, by the next share.
    const timer = setTimeout(() => start?.().catch(() => {}), SHEET_DEBOUNCE_MS)
    return () => {
      stale = true
      clearTimeout(timer)
      start = null
      file = null
    }
  })

  return {
    get file() {
      return file
    },
    build: () => start?.() ?? Promise.reject(new Error('no wine to share')),
  }
}
