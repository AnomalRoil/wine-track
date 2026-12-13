import { deleteLwin, getLwin, putLwin, type LwinCache } from './db'
import type { WineDraft } from './draft'
import { fillFromCode, LWIN_FORMAT, type LwinMeta, type LwinWine, type Scored } from './lwin'
import { fillWines, store } from './store.svelte'
import type { LwinRequest, LwinResult } from './lwin.worker'

const BASE = `${import.meta.env.BASE_URL}lwin/`

export const lwin = $state({
  /** The downloaded copy; null when none. */
  installed: null as LwinMeta | null,
  /** The published copy: null when the site has none, undefined until known or when offline. */
  remote: undefined as LwinMeta | null | undefined,
  busy: false,
  failed: false,
})

let worker: Worker | null = null
let nextId = 0
const pending = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>()

/** Fails every pending request and drops the worker, so the next request starts a new one. */
function stop(error: Error) {
  for (const p of pending.values()) p.reject(error)
  pending.clear()
  worker?.terminate()
  worker = null
}

function ask<K extends LwinRequest['kind']>(request: Extract<LwinRequest, { kind: K }>): Promise<LwinResult[K]> {
  if (!worker) {
    worker = new Worker(new URL('./lwin.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e) => {
      const { id, ok, result, error } = e.data
      const p = pending.get(id)
      pending.delete(id)
      if (ok) p?.resolve(result as never)
      else p?.reject(new Error(error))
    }
    // A worker script that cannot load (offline, or replaced by a deploy) would leave requests waiting.
    worker.onerror = (e) => stop(new Error(e.message || 'LWIN worker failed'))
    worker.onmessageerror = () => stop(new Error('unreadable LWIN worker message'))
  }
  const id = nextId++
  worker.postMessage({ id, request })
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }))
}

let started: Promise<void> | null = null

/** Reads which copy is installed, once it succeeds; the worker parses it in the background. */
export function initLwin(): Promise<void> {
  started ??= getLwin().then(
    (cache) => {
      lwin.installed = cache?.meta ?? null
      if (cache) ask({ kind: 'load' }).catch(() => {})
    },
    (error) => {
      started = null
      throw error
    },
  )
  return started
}

/** Whether a copy is installed; false when that cannot be read, which only means no suggestion. */
async function installed(): Promise<boolean> {
  await initLwin().catch(() => {})
  return lwin.installed !== null
}

/** Fetches the description of the published copy. */
export async function checkRemote(): Promise<void> {
  try {
    const response = await fetch(`${BASE}meta.json`, { cache: 'no-cache' })
    if (!response.ok) {
      lwin.remote = response.status === 404 ? null : undefined
      return
    }
    const meta = (await response.json()) as LwinMeta
    lwin.remote = meta.format >= 1 && meta.format <= LWIN_FORMAT ? meta : null
  } catch {
    lwin.remote = undefined
  }
}

/** Whether the published copy is newer, or in a newer format that holds more fields. */
export function updateAvailable(): boolean {
  const { installed, remote } = lwin
  return Boolean(installed && remote && (remote.date > installed.date || remote.format > installed.format))
}

/** Downloads the published copy, stores it and loads it into the worker. */
export async function downloadLwin(): Promise<void> {
  const meta = $state.snapshot(lwin.remote)
  if (!meta || lwin.busy) return
  lwin.busy = true
  lwin.failed = false
  let previous: LwinCache | undefined
  let replaced = false
  try {
    previous = await getLwin()
    const response = await fetch(`${BASE}lwin-wines.tsv.gz`, { cache: 'no-cache' })
    if (!response.ok) throw new Error(`${response.status}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    // A server may already have decoded it (Content-Encoding: gzip).
    const gzipped = bytes[0] === 0x1f && bytes[1] === 0x8b
    const data = gzipped
      ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).blob()
      : new Blob([bytes])
    await putLwin({ meta, data: new Blob([data], { type: 'text/tab-separated-values' }) })
    replaced = true
    if ((await ask({ kind: 'load' })) !== meta.rows) throw new Error('incomplete data')
    lwin.installed = meta
    // Only the stored wines miss the new copy's fields; a failure leaves them for the details lookup.
    await fillLinkedWines().catch(() => {})
  } catch {
    lwin.failed = true
    if (replaced) {
      if (previous) await putLwin(previous)
      else await deleteLwin()
      await ask({ kind: 'load' }).catch(() => {})
    }
  } finally {
    lwin.busy = false
  }
}

export async function removeLwin(): Promise<void> {
  if (lwin.busy) return
  lwin.busy = true
  try {
    await deleteLwin()
    lwin.installed = null
    if (worker !== null) await ask({ kind: 'load' })
  } finally {
    lwin.busy = false
  }
}

/** Wines named like `query`, best first; none when the database is not installed. */
export async function searchLwin(query: string, limit: number): Promise<Scored[]> {
  if (!(await installed())) return []
  // A lookup that fails only means no suggestion.
  return ask({ kind: 'search', query, limit }).catch(() => [])
}

/** The wine of each code; null for every code when the database is not installed. */
export async function findLwin(codes: string[]): Promise<(LwinWine | null)[]> {
  const none = codes.map(() => null)
  if (codes.length === 0 || !(await installed())) return none
  return ask({ kind: 'codes', codes }).catch(() => none)
}

/** The best matches of each draft; empty lists when the database is not installed. */
export async function matchLwin(drafts: WineDraft[], limit: number): Promise<Scored[][]> {
  const none = drafts.map(() => [])
  if (drafts.length === 0 || !(await installed())) return none
  return ask({ kind: 'match', drafts: drafts.map((d) => $state.snapshot(d)), limit }).catch(() => none)
}

/** The designations the installed copy knows; none when it is not installed. */
export async function lwinDesignations(): Promise<string[]> {
  // Only suggestions: a copy that cannot be read gives none.
  if (!(await installed().catch(() => false))) return []
  return ask({ kind: 'designations' }).catch(() => [])
}

/** Fills the empty site and designation of the wines linked to an LWIN code from the copy the worker holds. */
async function fillLinkedWines(): Promise<void> {
  const codes = [...new Set(store.wines.filter((w) => w.lwin && (!w.site.trim() || !w.designation.trim())).map((w) => w.lwin!))]
  if (codes.length === 0) return
  const byCode = new Map((await ask({ kind: 'codes', codes })).filter((w) => w !== null).map((w) => [w.lwin, w]))
  await fillWines((w) => {
    const found = w.lwin ? byCode.get(w.lwin) : undefined
    return found ? fillFromCode(w, found) : null
  })
}
