import { mergeAging, NO_AGING, webUrl } from "./aging";
import {
  foundAging,
  readGrapeLookup,
  type DetailsLookup,
  type WineDraft,
} from "./extract";
import { cleanShares, sameShares } from "./grapes";
import {
  REVIEW_FIELDS,
  suggestions,
  type ReviewField,
  type Suggestion,
} from "./review";
import type { Aging, Wine } from "./types";

/** A market value per bottle a lookup found, in the currency it was asked in. */
export interface ValueFound {
  amount: number;
  confidence: "listed-price" | "estimate";
  /** An http(s) link to the page the price comes from, or null. */
  sourceUrl: string | null;
}

/** What a details lookup found for a wine; the window and value may match what the wine has saved. */
export interface DetailsFound {
  suggestions: Suggestion[];
  aging: Aging | null;
  value: ValueFound | null;
}

/** The value of `lookup` rounded to cents; null when unknown, not positive or in another currency. */
export function readValue(
  lookup: DetailsLookup["value"],
  currency: string,
): ValueFound | null {
  const { perBottle, confidence } = lookup;
  if (
    confidence === "unknown" ||
    perBottle === null ||
    !Number.isFinite(perBottle) ||
    perBottle <= 0
  )
    return null;
  if (lookup.currency?.trim().toUpperCase() !== currency) return null;
  return {
    amount: Math.round(perBottle * 100) / 100,
    confidence,
    sourceUrl: webUrl(lookup.sourceUrl),
  };
}

const sameText = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** What a wine has saved that a details lookup can change outside the form. */
export type Saved = Aging & Pick<Wine, "value">;

/** The suggestions, drinking window and value a details lookup answers for `draft`. */
export function readDetails(
  draft: WineDraft,
  data: DetailsLookup,
  currency: string,
): DetailsFound {
  const completed = { ...draft };
  const grapes = readGrapeLookup(data.grapes);
  // A typical blend only fills an empty list: it never contradicts grapes the user entered.
  const typical = data.grapes.confidence === "typical-blend";
  if (
    data.grapes.confidence !== "unknown" &&
    grapes.grapes.length > 0 &&
    !(typical && draft.grapes.length > 0)
  ) {
    completed.grapes = grapes.grapes;
    // A share the source does not state keeps the one the user entered.
    completed.grapeShares = cleanShares(grapes.grapes, {
      ...draft.grapeShares,
      ...grapes.grapeShares,
    });
  }
  const region = data.region?.trim() || draft.region;
  const appellation = data.appellation?.trim() ?? "";
  completed.region = region;
  if (appellation && !sameText(appellation, region))
    completed.appellation = appellation;
  completed.country = data.country?.trim() || draft.country;
  if (data.color !== "unknown") completed.color = data.color;
  const about = {
    grapeShares: completed.grapeShares,
    sourceUrl: grapes.sourceUrl,
    typical,
  };
  const list = suggestions(draft, completed, "claude").map((s) =>
    s.field === "grapes" ? { ...s, ...about } : s,
  );
  // Shares a source states for the grapes already listed are worth a suggestion too.
  if (
    !list.some((s) => s.field === "grapes") &&
    !sameShares(completed.grapeShares, draft.grapeShares)
  ) {
    list.unshift({
      field: "grapes",
      value: completed.grapes,
      ...about,
      source: "claude",
      status: "pending",
      edited: false,
    });
  }
  // The taste profile is left to the drinking-window lookup, whose editor shows it.
  const found = foundAging({ ...data.aging, profile: null });
  // A window with no advice counts as none, so a retry keeps the one already accepted.
  const aging = found && changesAging(NO_AGING, found) ? found : null;
  const value = readValue(data.value, currency);
  return {
    suggestions: list,
    aging,
    value,
  };
}

/** One finding of a details lookup under review, and whether applying the review takes it. */
export type ReviewRow =
  | { kind: "field"; suggestion: Suggestion; accepted: boolean }
  | { kind: "aging"; found: Aging; accepted: boolean }
  | { kind: "value"; found: ValueFound; accepted: boolean };

function isEmpty(draft: WineDraft, field: ReviewField): boolean {
  const value = draft[field];
  // 'other' is the color a wine gets when none is known.
  if (field === "color") return value === "other";
  return (
    value === null ||
    value.length === 0 ||
    (typeof value === "string" && value.trim() === "")
  );
}

/**
 * The rows to review for what `found` and an LWIN match propose against `draft` and the window
 * and value `current` holds, in form order. A row that only fills empty fields starts accepted;
 * one that replaces a value does not.
 */
export function reviewRows(
  draft: WineDraft,
  current: Saved,
  found: DetailsFound,
  lwin: readonly Suggestion[],
): ReviewRow[] {
  // The web answer wins over the LWIN match for a field both propose.
  const proposed = [
    ...found.suggestions,
    ...lwin.filter((l) => !found.suggestions.some((s) => s.field === l.field)),
  ];
  const rows: ReviewRow[] = REVIEW_FIELDS.flatMap((field) =>
    proposed
      .filter((s) => s.field === field)
      .map((s) => ({
        kind: "field" as const,
        suggestion: s,
        accepted: isEmpty(draft, field),
      })),
  );
  if (found.aging && changesAging(current, found.aging))
    rows.push({
      kind: "aging",
      found: found.aging,
      accepted: !overwritesAging(current, found.aging),
    });
  if (found.value && found.value.amount !== current.value)
    rows.push({
      kind: "value",
      found: found.value,
      accepted: current.value === null,
    });
  return rows;
}

/** What applying the accepted `rows` changes: the draft, and the window and value to save with it, or null. */
export function applyRows(
  draft: WineDraft,
  rows: readonly ReviewRow[],
): { draft: WineDraft; aging: Aging | null; value: number | null } {
  const next = { ...draft };
  let aging: Aging | null = null;
  let value: number | null = null;
  for (const row of rows) {
    if (!row.accepted) continue;
    if (row.kind === "aging") aging = row.found;
    else if (row.kind === "value") value = row.found.amount;
    else {
      const s = row.suggestion;
      Object.assign(next, { [s.field]: s.value });
      if (s.field === "grapes") next.grapeShares = s.grapeShares ?? {};
    }
  }
  return { draft: next, aging, value };
}

function overwritesAging(current: Aging, found: Aging): boolean {
  const merged = mergeAging(current, found);
  return (Object.keys(NO_AGING) as (keyof Aging)[]).some(
    (k) =>
      current[k] !== null &&
      JSON.stringify(merged[k]) !== JSON.stringify(current[k]),
  );
}

function changesAging(saved: Aging, found: Aging): boolean {
  const merged = mergeAging(saved, found);
  return (Object.keys(NO_AGING) as (keyof Aging)[]).some(
    (k) => JSON.stringify(merged[k]) !== JSON.stringify(saved[k]),
  );
}

/** The patch recording `value` as a wine's value on `date`, one history point per day; empty when unchanged. */
export function valuePatch(
  wine: Pick<Wine, "value" | "valueHistory">,
  value: number | null,
  date: string,
): Partial<Wine> {
  if (value === wine.value) return {};
  return {
    value,
    valueHistory: [
      ...wine.valueHistory.filter((p) => p.date !== date),
      { date, value },
    ],
  };
}

/** What accepting a lookup's drinking windows, replayed in order, and value changes on `wine`, merged as the aging lookup merges. */
export function acceptedPatch(
  wine: Wine,
  accepted: { aging: readonly Aging[]; value: number | null },
  date: string,
): Partial<Wine> {
  const patch: Partial<Wine> =
    accepted.value === null ? {} : valuePatch(wine, accepted.value, date);
  if (accepted.aging.length > 0) {
    const merged = accepted.aging.reduce<Aging>(mergeAging, wine);
    for (const key of Object.keys(NO_AGING) as (keyof Aging)[])
      Object.assign(patch, { [key]: merged[key] });
  }
  return patch;
}
