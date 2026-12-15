import * as aging from './messages/aging'
import * as check from './messages/check'
import * as core from './messages/core'
import * as dashboard from './messages/dashboard'
import * as diagnostics from './messages/diagnostics'
import * as io from './messages/io'
import * as lwin from './messages/lwin'
import * as nav from './messages/nav'
import * as photos from './messages/photos'
import * as rack from './messages/rack'
import * as share from './messages/share'
import * as storage from './messages/storage'
import * as tasting from './messages/tasting'
import { LOCALES, settings, type Locale } from './settings.svelte'

// Each feature keeps its messages in its own module under ./messages; list them here.
const modules = [core, nav, aging, tasting, dashboard, rack, storage, io, lwin, diagnostics, photos, share, check] as const

type KeysOf<T> = T extends unknown ? keyof T : never
export type MessageKey = KeysOf<(typeof modules)[number]['en']>

const dict = Object.fromEntries(
  LOCALES.map((locale) => [locale, Object.assign({}, ...modules.map((m) => m[locale]))]),
) as Record<Locale, Record<MessageKey, string>>

const pluralRules = new Map<Locale, Intl.PluralRules>()

/**
 * Translates `key`, filling `{name}` with `params.name`, and `{name|one|other}` with the form that
 * matches the count `params.name` in the current locale.
 */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  let msg: string = dict[settings.locale][key]
  if (params) {
    let rules = pluralRules.get(settings.locale)
    if (!rules) pluralRules.set(settings.locale, (rules = new Intl.PluralRules(settings.locale)))
    // One pass, so a value containing "{name}" is not filled in turn.
    msg = msg.replace(/\{(\w+)(?:\|([^|}]*)\|([^}]*))?\}/g, (match, name: string, one?: string, other?: string) => {
      if (one === undefined) return name in params ? String(params[name]) : match
      return rules.select(Number(params[name])) === 'one' ? one : other!
    })
  }
  return msg
}
