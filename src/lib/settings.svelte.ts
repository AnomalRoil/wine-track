import { TEMP_UNITS, type TempUnit } from './aging'

export const LOCALES = ['en', 'fr', 'de'] as const
export type Locale = (typeof LOCALES)[number]

export const MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'] as const
export type Model = (typeof MODELS)[number]

export const CURRENCIES = ['EUR', 'CHF', 'USD', 'GBP', 'CAD', 'AUD', 'JPY'] as const
export type Currency = (typeof CURRENCIES)[number]

export interface Settings {
  apiKey: string
  workspaceId: string
  model: Model
  locale: Locale
  currency: Currency
  tempUnit: TempUnit
  /** Masks every amount shown in the app. */
  hidePrices: boolean
  lastBackupAt: number | null
}

const STORAGE_KEY = 'wine-track:settings'

function detectLocale(): Locale {
  const lang = navigator.language.toLowerCase().slice(0, 2)
  return LOCALES.find((l) => l === lang) ?? 'en'
}

// A model dropped from MODELS moves to the latest model of its tier.
const SUCCESSORS: Record<string, Model> = {
  'claude-opus-5': 'claude-opus-5-5',
  'claude-sonnet-4-6': 'claude-sonnet-5-5',
  'claude-haiku-4-5': 'claude-haiku-5-5',
}

function storedModel(model: unknown): Model | undefined {
  if (MODELS.includes(model as Model)) return model as Model
  return typeof model === 'string' ? SUCCESSORS[model] : undefined
}

function load(): Settings {
  const defaults: Settings = {
    apiKey: '',
    workspaceId: '',
    model: 'claude-sonnet-5-5',
    locale: detectLocale(),
    currency: 'EUR',
    tempUnit: 'C',
    hidePrices: false,
    lastBackupAt: null,
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return defaults
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return defaults
    const stored = parsed as Record<string, unknown>
    return {
      apiKey: typeof stored.apiKey === 'string' ? stored.apiKey : defaults.apiKey,
      workspaceId: typeof stored.workspaceId === 'string' ? stored.workspaceId : defaults.workspaceId,
      model: storedModel(stored.model) ?? defaults.model,
      locale: LOCALES.includes(stored.locale as Locale) ? (stored.locale as Locale) : defaults.locale,
      currency: CURRENCIES.includes(stored.currency as Currency) ? (stored.currency as Currency) : defaults.currency,
      tempUnit: TEMP_UNITS.includes(stored.tempUnit as TempUnit) ? (stored.tempUnit as TempUnit) : defaults.tempUnit,
      hidePrices: typeof stored.hidePrices === 'boolean' ? stored.hidePrices : defaults.hidePrices,
      lastBackupAt:
        typeof stored.lastBackupAt === 'number' && Number.isFinite(stored.lastBackupAt)
          ? stored.lastBackupAt
          : defaults.lastBackupAt,
    }
  } catch {
    return defaults
  }
}

export const settings: Settings = $state(load())

$effect.root(() => {
  $effect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
    } catch {
      // Storage may be unavailable or full (e.g. private browsing); keep running in memory.
    }
  })
})

/** Whether an API key is set, which the label reading and online lookups need. */
export function hasApiKey(): boolean {
  return settings.apiKey.trim() !== ''
}
