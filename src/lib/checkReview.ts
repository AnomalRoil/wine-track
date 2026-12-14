import { MAX_YEAR, MIN_YEAR } from './aging'
import { SEVERITIES, type Finding, type Severity } from './audit'
import type { Issue } from './checkAi'
import { wineHash, type Dismissal, type WineCheck } from './checkRun'
import { applyRows, changedExtras, extrasOf, FIX_FIELDS, readDetails, reviewRows, type FixField, type ReviewRow } from './details'
import { changedFields, draftOf, identity, type WineDraft } from './draft'
import { REVIEW_FIELDS, type ReviewField, type Suggestion } from './review'
import type { Wine } from './types'

/** A finding the review can only show, for the user to fix by hand or dismiss. */
export type Note = { key: string; severity: Severity } & ({ source: 'check'; finding: Finding } | { source: 'claude'; issue: Issue })

/** What a collection check found for one wine, minus what the user dismissed for its current state. */
export interface WineReview {
  rows: ReviewRow[]
  /** Why the rows are proposed: the findings a row fixes. */
  reasons: Note[]
  /** Findings no row fixes, for the user to fix by hand or dismiss. */
  notes: Note[]
  /** The worst severity among rows and notes; null when nothing is left. */
  severity: Severity | null
  /** The wine changed since Claude checked it, so its answer is left out. */
  stale: boolean
}

/** The key a dismissal remembers a row by: the field and the whole change proposed. */
export function rowKey(row: ReviewRow): string {
  if (row.kind === 'field') {
    const s = row.suggestion
    return `field:${s.field}:${JSON.stringify(s.field === 'grapes' ? [s.value, s.grapeShares ?? {}] : s.value)}`
  }
  if (row.kind === 'fix') return `fix:${row.field}:${JSON.stringify(row.value)}`
  if (row.kind === 'aging') return `aging:${JSON.stringify(row.found)}`
  return `value:${row.found.amount}`
}

function isReviewField(key: string): key is ReviewField {
  return (REVIEW_FIELDS as readonly string[]).includes(key)
}

function isFixField(key: string): key is FixField {
  return (FIX_FIELDS as readonly string[]).includes(key)
}

/** A vintage as Claude proposes it, or undefined when it is not a year. */
function year(text: string): number | undefined {
  const n = Number(text.trim())
  return Number.isInteger(n) && n >= MIN_YEAR && n <= MAX_YEAR ? n : undefined
}

const NO_VALUE = { perBottle: null, currency: null, confidence: 'unknown', sourceUrl: null } as const

function fixed(draft: WineDraft, issue: Issue): boolean {
  if (issue.proposed === null || !(issue.field in draft)) return false
  const current = draft[issue.field as keyof WineDraft]
  if (issue.field === 'vintage') return year(issue.proposed) === current
  return typeof current === 'string' && identity(current) === identity(issue.proposed)
}

function fieldOf(r: ReviewRow): string {
  return r.kind === 'field' ? r.suggestion.field : r.kind === 'fix' ? r.field : 'window'
}

function worst(severities: Severity[]): Severity | null {
  return SEVERITIES.find((s) => severities.includes(s)) ?? null
}

/**
 * The rows to review and the notes to show for `wine`: the fixes the local `findings` know, and what
 * Claude's `check` answered unless the wine changed since. Claude's proposal wins for a field both propose.
 */
export function reviewWine(wine: Wine, findings: readonly Finding[], check: WineCheck | undefined, dismissed: Dismissal | undefined): WineReview {
  const draft = draftOf(wine)
  const hash = wineHash(wine)
  const stale = check !== undefined && check.hash !== hash
  const answer = stale ? undefined : check?.answer
  // An issue whose proposal the record now holds was fixed, by accepting it or by hand.
  const issues = (answer?.issues ?? []).filter((i) => !fixed(draft, i))

  const local: Suggestion[] = []
  const fixes = new Map<FixField, ReviewRow & { kind: 'fix' }>()
  for (const f of findings) {
    for (const [field, value] of Object.entries(f.fix ?? {})) {
      if (isReviewField(field)) local.push({ field, value, source: 'check', status: 'pending', edited: false } as Suggestion)
      else if (isFixField(field)) fixes.set(field, { kind: 'fix', field, value: value as never, source: 'check', accepted: false })
    }
  }
  for (const issue of issues) {
    if (!isFixField(issue.field) || issue.proposed === null) continue
    const value = issue.field === 'vintage' ? year(issue.proposed) : issue.proposed.trim()
    if (value === undefined || value === '' || value === draft[issue.field]) continue
    fixes.set(issue.field, { kind: 'fix', field: issue.field, value, source: 'claude', accepted: false })
  }

  const found = answer ? readDetails(draft, { ...answer, value: NO_VALUE }, '') : { suggestions: [], aging: null, value: null }
  // A check looks for problems: the window only when one is reported, never the market value.
  const windowFlagged = issues.some((i) => i.field === 'window') || findings.some((f) => f.field === 'window')
  const rows = [
    ...[...fixes.values()].sort((a, b) => FIX_FIELDS.indexOf(a.field) - FIX_FIELDS.indexOf(b.field)),
    ...reviewRows(draft, extrasOf(wine), { ...found, aging: windowFlagged ? found.aging : null, value: null }, local),
  ]

  const shown = new Set(rows.map(fieldOf))
  const notes: Note[] = [
    ...findings.filter((f) => !f.fix).map((finding): Note => ({ key: `check:${finding.reason}`, severity: finding.severity, source: 'check', finding })),
    ...issues.filter((i) => !shown.has(i.field)).map((issue): Note => ({ key: `claude:${issue.field}:${issue.problem}`, severity: issue.severity, source: 'claude', issue })),
  ]

  const gone = new Set(dismissed?.hash === hash ? dismissed.keys : [])
  const keptRows = rows.filter((r) => !gone.has(rowKey(r)))
  const keptNotes = notes.filter((n) => !gone.has(n.key))
  const kept = new Set(keptRows.map(fieldOf))
  const reasons: Note[] = [
    ...findings
      .filter((f) => Object.keys(f.fix ?? {}).some((field) => kept.has(field)))
      .map((finding): Note => ({ key: `check:${finding.reason}`, severity: finding.severity, source: 'check', finding })),
    ...issues.filter((i) => kept.has(i.field)).map((issue): Note => ({ key: `claude:${issue.field}:${issue.problem}`, severity: issue.severity, source: 'claude', issue })),
  ]
  const rowSeverity = (r: ReviewRow): Severity => {
    const field = fieldOf(r)
    const reported = [...findings.filter((f) => f.fix && field in f.fix).map((f) => f.severity), ...issues.filter((i) => i.field === field).map((i) => i.severity)]
    return worst(reported) ?? 'low'
  }
  return { rows: keptRows, reasons, notes: keptNotes, severity: worst([...keptRows.map(rowSeverity), ...keptNotes.map((n) => n.severity)]), stale }
}

/**
 * The keys to dismiss once the user reviewed `rows`, edited from `review`: every row proposed, and the
 * reasons for them. Otherwise an edited proposal comes back as first proposed, and an issue the record
 * cannot tell fixed, such as grapes or the window, shows as a note.
 */
export function reviewedKeys(review: WineReview | undefined, rows: readonly ReviewRow[]): string[] {
  const fields = new Set(rows.map(fieldOf))
  const reasons = (review?.reasons ?? []).filter((n) => n.source === 'claude' && fields.has(n.issue.field))
  return [...[...(review?.rows ?? []), ...rows].map(rowKey), ...reasons.map((n) => n.key)]
}

/** The change the accepted `rows` make to `wine`, for the normal save path; empty when none is accepted. */
export function applyReview(wine: Wine, rows: readonly ReviewRow[]): Partial<Wine> {
  const draft = draftOf(wine)
  const extras = extrasOf(wine)
  const applied = applyRows(draft, extras, rows)
  // A check never proposes a market value, so only the window can change among the extras.
  return { ...changedExtras(applied.extras, extras), ...changedFields(applied.draft, draft) }
}

/** `dismissed` with `keys` added for the wine's current state, dropping keys of an earlier state. */
export function dismiss(dismissed: Dismissal | undefined, wine: Wine, keys: readonly string[]): Dismissal {
  const hash = wineHash(wine)
  const kept = dismissed?.hash === hash ? dismissed.keys : []
  return { hash, keys: [...new Set([...kept, ...keys])] }
}
