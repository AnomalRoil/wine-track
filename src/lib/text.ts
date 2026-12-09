/** Lowercase, without accents, spaces or punctuation: "Größe (cl)" → "grossecl". */
export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replaceAll('ß', 'ss')
    .replace(/[^a-z0-9]/g, '')
}

/**
 * Compares names ignoring case, spacing and accents on Latin letters (Château = Chateau).
 * Unlike fold, it keeps every script's letters apart, including marks that change a
 * non-Latin letter (は ≠ ば).
 */
export function identity(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Canonical identity of a wine's name and producer pair. */
export function nameKey(w: { name: string; producer: string }): string {
  return JSON.stringify([identity(w.name), identity(w.producer)])
}
