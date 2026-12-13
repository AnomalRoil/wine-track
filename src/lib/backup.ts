import { z } from 'zod'
import { MAX_YEAR, MIN_YEAR, webUrl } from './aging'
import { fitCrop, ROTATIONS } from './crop'
import { ISO_DATE } from './date'
import type { Data } from './db'
import { defaultCellar, migrateRacksV2, migrateWinesV1, normalizeData } from './migrate'
import { normalizeTasting, SCALES, SHADES } from './tasting'
import { MAX_COLUMNS, MAX_DEPTH, MAX_ROWS, slotId } from './racks'
import { MOVEMENT_KINDS, RACK_LAYOUTS, WINDOW_SOURCES, WINE_COLORS, type Photo } from './types'

const date = z.string().regex(ISO_DATE)

const calendarYear = z.number().int().min(MIN_YEAR).max(MAX_YEAR)
const year = calendarYear.nullable().default(null)
const axis = z.number().min(0).max(10)

const WineV1Schema = z.object({
  id: z.string(),
  name: z.string(),
  producer: z.string(),
  vintage: calendarYear.nullable(),
  grapes: z.array(z.string()),
  region: z.string(),
  country: z.string(),
  color: z.enum(WINE_COLORS),
  photoId: z.string().nullable(),
  bottlesOwned: z.number().int().min(0),
  drinkBy: z.string().nullable(),
  tasteAgainOn: z.string().nullable(),
  createdAt: z.number(),
})

const WineV3Schema = WineV1Schema.omit({ bottlesOwned: true }).extend({
  sizeCl: z.number().positive(),
  tags: z.array(z.string()),
  wished: z.boolean(),
  value: z.number().min(0).nullable(),
  valueHistory: z.array(z.object({ date, value: z.number().min(0).nullable() })),
  lwin: z.string().regex(/^\d{7}$/).nullable().default(null),
  // Out-of-range and dangling shares are cleaned by normalizeData.
  grapeShares: z.record(z.string(), z.number()).default({}),
  appellation: z.string().default(''),
  site: z.string().default(''),
  designation: z.string().default(''),
  // Aging fields arrived within version 2: older backups lack them.
  drinkFrom: year,
  peakFrom: year,
  peakUntil: year,
  drinkUntil: year,
  servingMinC: z.number().nullable().default(null),
  servingMaxC: z.number().nullable().default(null),
  decantMinutes: z.number().int().min(0).nullable().default(null),
  profile: z
    .object({ body: axis, tannin: axis, sweetness: axis, acidity: axis, fizz: axis })
    .nullable()
    .default(null),
  windowSource: z
    .object({ kind: z.enum(WINDOW_SOURCES), url: z.string().nullable().transform(webUrl) })
    .nullable()
    .default(null),
})

const WineSchema = WineV3Schema.omit({ photoId: true }).extend({ photoIds: z.array(z.string()) })

function answer<K extends keyof typeof SCALES>(name: K) {
  return z.enum(SCALES[name]).nullable().default(null)
}

const SheetSchema = z.object({
  people: z.array(z.string()).default([]),
  place: z.string().default(''),
  meal: z.string().default(''),
  photoIds: z.array(z.string()).default([]),
  clarity: answer('clarity'),
  colorIntensity: answer('colorIntensity'),
  shade: z.enum(Object.keys(SHADES) as [keyof typeof SHADES]).nullable().default(null),
  noseIntensity: answer('noseIntensity'),
  openness: answer('openness'),
  aromas: z.array(z.string()).default([]),
  sweetness: answer('sweetness'),
  acidity: answer('acidity'),
  tannin: answer('tannin'),
  body: answer('body'),
  finish: answer('finish'),
  conclusion: z.string().default(''),
})

const TastingSchema = z
  .object({
    id: z.string(),
    wineId: z.string(),
    date: z.string(),
    rating: z.number(),
    notes: z.string(),
    sheet: SheetSchema.optional(),
  })
  .transform(normalizeTasting)

const CellarSchema = z.object({
  id: z.string(),
  name: z.string(),
  position: z.number(),
  storage: z.record(z.string(), z.string()).default({}),
})

const MovementSchema = z.object({
  id: z.string(),
  wineId: z.string(),
  date,
  kind: z.enum(MOVEMENT_KINDS),
  quantity: z.number().int().positive(),
  cellarId: z.string(),
  toCellarId: z.string().nullable(),
  unitPrice: z.number().min(0).nullable(),
  // Arrived within version 2: older backups lack it.
  place: z.string().default(''),
  note: z.string(),
})

const RackSchema = z.object({
  id: z.string(),
  cellarId: z.string(),
  name: z.string(),
  columns: z.number().int().min(1).max(MAX_COLUMNS),
  rows: z.number().int().min(1).max(MAX_ROWS),
  depth: z.number().int().min(1).max(MAX_DEPTH),
  layout: z.enum(RACK_LAYOUTS),
  position: z.number(),
})

const RackV2Schema = RackSchema.extend({ layout: z.enum(['lying', 'standing', 'diamond']) })

const PlacementSchema = z.object({
  id: z.string(),
  rackId: z.string(),
  layer: z.number().int().min(0),
  row: z.number().int().min(0),
  column: z.number().int().min(0),
  wineId: z.string(),
})
  // The grid finds bottles by slot id; any other id would hide the bottle.
  .refine((p) => p.id === slotId(p))

// Crops saved before fitCrop existed may be off by a rounding error, e.g. a y of -1e-17.
const EPSILON = 1e-9
const share = z.number().min(-EPSILON).max(1 + EPSILON)

const CropSchema = z
  .object({
    x: share,
    y: share,
    width: share.positive(),
    height: share.positive(),
    rotation: z.union(ROTATIONS.map((r) => z.literal(r))),
  })
  .refine((c) => c.x + c.width <= 1 + EPSILON && c.y + c.height <= 1 + EPSILON)

const ImageSchema = z.object({ mediaType: z.string(), data: z.string() })

// Version 3 photos carry the image alone; the original and crop arrived in version 4, the text in version 5.
const PhotoV4Schema = ImageSchema.extend({
  id: z.string(),
  original: ImageSchema.optional(),
  crop: CropSchema.optional(),
})

const PhotoSchema = PhotoV4Schema.extend({ text: z.string().optional() })

const BackupV1Schema = z.object({
  app: z.literal('wine-track'),
  version: z.literal(1),
  exportedAt: z.string(),
  wines: z.array(WineV1Schema),
  tastings: z.array(TastingSchema),
  photos: z.array(PhotoV4Schema),
})

// Rows counted from the top.
const BackupV2Schema = z.object({
  app: z.literal('wine-track'),
  version: z.literal(2),
  exportedAt: z.string(),
  wines: z.array(WineV3Schema),
  tastings: z.array(TastingSchema),
  cellars: z.array(CellarSchema).min(1),
  movements: z.array(MovementSchema),
  racks: z.array(RackV2Schema).default([]),
  placements: z.array(PlacementSchema).default([]),
  photos: z.array(PhotoV4Schema),
})

// One photo per wine.
const BackupV3Schema = BackupV2Schema.extend({
  version: z.literal(3),
  racks: z.array(RackSchema).default([]),
})

const BackupV4Schema = BackupV3Schema.extend({
  version: z.literal(4),
  wines: z.array(WineSchema),
})

const BackupSchema = BackupV4Schema.extend({
  version: z.literal(5),
  photos: z.array(PhotoSchema),
})

export type Backup = z.infer<typeof BackupSchema>
export type BackupPhoto = Backup['photos'][number]

export function serializeBackup(data: Data, photos: BackupPhoto[], exportedAt: string): string {
  const backup: Backup = { app: 'wine-track', version: 5, exportedAt, ...data, photos }
  return JSON.stringify(backup)
}

/** Serializes a snapshot, encoding its photos with `encode`. Thumbnails stay out: they are made again on demand. */
export async function encodeBackup(data: Data, photos: Photo[], encode: (blob: Blob) => Promise<string>, exportedAt: string): Promise<string> {
  const image = async (blob: Blob) => ({ mediaType: blob.type || 'image/jpeg', data: await encode(blob) })
  const encoded = await Promise.all(
    photos.map(async (p) => ({
      id: p.id,
      ...(await image(p.blob)),
      ...(p.original && p.crop && { original: await image(p.original), crop: fitCrop(p.crop) }),
      ...(p.text !== undefined && { text: p.text }),
    })),
  )
  return serializeBackup(data, encoded, exportedAt)
}

/** The photos of a parsed backup, decoding images with `decode`; a crop without its original is dropped. */
export function decodePhotos(photos: BackupPhoto[], decode: (data: string, mediaType: string) => Blob): Photo[] {
  return photos.map(({ id, mediaType, data, original, crop, text }) => ({
    id,
    blob: decode(data, mediaType),
    ...(original && crop && { original: decode(original.data, original.mediaType), crop: fitCrop(crop) }),
    ...(text !== undefined && { text }),
  }))
}

/** Parses a backup of any known version, upgraded to the current format; null if invalid. */
export function parseBackup(json: string): Backup | null {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return null
  }
  const current = BackupSchema.safeParse(raw)
  if (current.success) return normalizeData(current.data)
  const v4 = BackupV4Schema.safeParse(raw)
  if (v4.success) return normalizeData({ ...v4.data, version: 5 as const })
  const v3 = BackupV3Schema.safeParse(raw)
  if (v3.success) return normalizeData({ ...v3.data, version: 5 as const })
  const v2 = BackupV2Schema.safeParse(raw)
  if (v2.success) return normalizeData({ ...v2.data, version: 5 as const, ...migrateRacksV2(v2.data.racks, v2.data.placements) })
  const v1 = BackupV1Schema.safeParse(raw)
  if (!v1.success) return null
  const { wines, movements } = migrateWinesV1(v1.data.wines)
  return normalizeData({ ...v1.data, version: 5 as const, wines, movements, cellars: [defaultCellar()], racks: [], placements: [] })
}
