import { NO_AGING, withAging } from './aging'
import { cleanShares } from './grapes'
import { place } from './racks'
import { normalizeTasting } from './tasting'
import { STANDARD_SIZE_CL, type Aging, type Cellar, type Movement, type Placement, type Rack, type RackLayout, type Tasting, type Wine } from './types'

/** Id of the cellar created on first run and by the v1 → v2 migration. */
export const DEFAULT_CELLAR_ID = 'main'

export function defaultCellar(): Cellar {
  return { id: DEFAULT_CELLAR_ID, name: '', position: 0, storage: {} }
}

/** A wine as stored before it had several photos. */
type WineV3 = Omit<Wine, 'photoIds'> & { photoId: string | null }

/** A wine as stored before cellars existed: stock was a plain counter. */
export type WineV1 = Omit<WineV3, 'sizeCl' | 'tags' | 'appellation' | 'site' | 'designation' | 'lwin' | 'grapeShares' | 'wished' | 'value' | 'valueHistory' | keyof Aging> & {
  bottlesOwned: number
}

/** Converts v1 wines, turning each stock counter into one addition to the default cellar. */
export function migrateWinesV1(old: WineV1[]): { wines: WineV3[]; movements: Movement[] } {
  const wines: WineV3[] = []
  const movements: Movement[] = []
  for (const { bottlesOwned, ...rest } of old) {
    wines.push({ ...rest, ...NO_AGING, appellation: '', site: '', designation: '', grapeShares: {}, sizeCl: STANDARD_SIZE_CL, tags: [], lwin: null, wished: false, value: null, valueHistory: [] })
    if (bottlesOwned > 0) {
      movements.push({
        id: `${rest.id}-v1`,
        wineId: rest.id,
        date: new Date(rest.createdAt).toISOString().slice(0, 10),
        kind: 'add',
        quantity: bottlesOwned,
        cellarId: DEFAULT_CELLAR_ID,
        toCellarId: null,
        unitPrice: null,
        place: '',
        note: '',
      })
    }
  }
  return { wines, movements }
}

/** Fills fields added to cellars after they were first stored. */
export function normalizeCellar(cellar: Omit<Cellar, 'storage'> & Partial<Cellar>): Cellar {
  return { ...cellar, storage: cellar.storage ?? {} }
}

/** A rack as stored while rows counted from the top and odd rows from the top were shifted right. */
export type RackV2 = Omit<Rack, 'layout'> & { layout: 'lying' | 'standing' | 'diamond' }

/** The shifted layout that draws a legacy `diamond` rack of `rows` rows as before. */
export function legacyLayout(rows: number): RackLayout {
  return rows % 2 === 0 ? 'diamond-left' : 'diamond-right'
}

/**
 * Converts racks and placements stored with rows counted from the top: rows now count
 * from the bottom, so every bottle and the rack drawing stay where they were.
 * Placements outside their rack stay as they are; loading frees them.
 */
export function migrateRacksV2(racks: RackV2[], placements: Placement[]): { racks: Rack[]; placements: Placement[] } {
  const rows = new Map(racks.map((r) => [r.id, r.rows]))
  return {
    racks: racks.map((r) => ({ ...r, layout: r.layout === 'diamond' ? legacyLayout(r.rows) : r.layout })),
    placements: placements.map((p) => {
      const n = rows.get(p.rackId)
      return n === undefined || p.row >= n ? p : place({ ...p, row: n - 1 - p.row }, p.wineId)
    }),
  }
}

/** Fills fields added to movements after they were first stored. */
export function normalizeMovement(movement: Omit<Movement, 'place'> & Partial<Movement>): Movement {
  return { place: '', ...movement }
}

/** A wine as stored by any version: fields added later may be missing, and the single photo may still be there. */
export type StoredWine = Omit<Wine, 'lwin' | 'appellation' | 'site' | 'designation' | 'grapeShares' | 'photoIds' | keyof Aging> & Partial<Wine> & { photoId?: string | null }

/** Fills fields added to wines after they were first stored, and turns a single photo into a list. */
export function normalizeWine({ photoId, ...wine }: StoredWine): Wine {
  return {
    lwin: null,
    appellation: '',
    site: '',
    designation: '',
    ...withAging(wine),
    photoIds: wine.photoIds ?? (photoId ? [photoId] : []),
    grapeShares: cleanShares(wine.grapes, wine.grapeShares ?? {}),
  }
}

/** Normalizes every collection record consistently across load, backup export, and backup import. */
export function normalizeData<
  D extends {
    wines: StoredWine[]
    tastings: Tasting[]
    cellars: Parameters<typeof normalizeCellar>[0][]
    movements: Parameters<typeof normalizeMovement>[0][]
  },
>(
  data: D,
): Omit<D, 'wines' | 'tastings' | 'cellars' | 'movements'> & {
  wines: Wine[]
  tastings: Tasting[]
  cellars: Cellar[]
  movements: Movement[]
} {
  return {
    ...data,
    wines: data.wines.map(normalizeWine),
    tastings: data.tastings.map(normalizeTasting),
    cellars: data.cellars.map(normalizeCellar),
    movements: data.movements.map(normalizeMovement),
  }
}
