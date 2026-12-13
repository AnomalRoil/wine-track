import { NO_AGING } from './aging'
import { changedFields, emptyDraft, type WineDraft } from './draft'
import { emptySheet } from './tasting'
import type { Aging, Photo, TastingSheet } from './types'

/** What a user types or picks in the capture form, besides its photos. */
export interface CaptureInput {
  draft: WineDraft
  aging: Aging
  quantity: number
  unitPrice: number | null
  place: string
  tastingDate: string
  rating: number
  notes: string
  sheet: TastingSheet
  sheetPhotos: Record<string, Photo>
}

/** The capture form as it opens on `date`. */
export function blankInput(date: string): CaptureInput {
  return {
    draft: emptyDraft(),
    aging: { ...NO_AGING },
    quantity: 1,
    unitPrice: null,
    place: '',
    tastingDate: date,
    rating: 3.5,
    notes: '',
    sheet: emptySheet(),
    sheetPhotos: {},
  }
}

/** True when `input` differs from the form opened on `date`, so closing it loses something. */
export function inputStarted(input: CaptureInput, date: string): boolean {
  const blank = blankInput(date)
  const trimmed = (i: CaptureInput) => ({ ...i, place: i.place.trim(), notes: i.notes.trim(), draft: null })
  return Object.keys(changedFields(input.draft, blank.draft)).length > 0 || Object.keys(changedFields(trimmed(input), trimmed(blank))).length > 0
}
