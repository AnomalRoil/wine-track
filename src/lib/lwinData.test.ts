import { gzipSync } from 'node:zlib'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LwinCache } from './db'
import { emptyDraft } from './extract'
import type { LwinWine } from './lwin'
import type { LwinRequest } from './lwin.worker'
import { store } from './store.svelte'
import { makeWine } from './testing'
import { checkRemote, downloadLwin, initLwin, lwin, matchLwin, removeLwin, searchLwin, updateAvailable } from './lwinData.svelte'

let stored: LwinCache | undefined
vi.mock('./db', () => ({
  getLwin: vi.fn(async () => stored),
  putLwin: vi.fn(async (cache: LwinCache) => void (stored = cache)),
  deleteLwin: vi.fn(async () => void (stored = undefined)),
  putWine: vi.fn(async () => {}),
}))
const db = await import('./db')

const fourchaume: LwinWine = {
  lwin: '1181812',
  producer: 'Domaine Jean Dauvissat',
  label: 'Chablis Premier Cru, Fourchaume',
  country: 'France',
  region: 'Burgundy',
  subRegion: 'Chablis',
  colour: 'White',
  subType: 'Still',
  site: 'Fourchaume',
  designation: 'AOP',
  firstVintage: null,
  finalVintage: null,
}

/** Answers "load" with the rows stored, as the real worker would parse them; crashes when told to. */
let crash = false
let workersSpawned = 0
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: ((e: { message: string }) => void) | null = null
  constructor() {
    workersSpawned++
  }
  postMessage({ id, request }: { id: number; request: LwinRequest }) {
    setTimeout(async () => {
      if (crash) return this.onerror?.({ message: 'failed to load' })
      if (request.kind === 'codes') return this.onmessage?.({ data: { id, ok: true, result: request.codes.map((c) => (c === fourchaume.lwin ? fourchaume : null)) } })
      const text = stored ? await stored.data.text() : ''
      this.onmessage?.({ data: { id, ok: true, result: Math.max(text.split('\n').filter(Boolean).length - 1, 0) } })
    })
  }
  terminate() {}
}
vi.stubGlobal('Worker', FakeWorker)

const tsv = '{"format":1}\nrow 1\nrow 2\n'
const meta = (date: string, rows = 2) => ({ format: 1, rows, date, bytes: 10 })
const serve = (body: BodyInit | null, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })))

beforeEach(() => {
  stored = undefined
  crash = false
  workersSpawned = 0
  Object.assign(lwin, { installed: null, remote: meta('2026-02-01'), busy: false, failed: false })
  vi.clearAllMocks()
})

describe('downloadLwin', () => {
  const encodings = [
    { name: 'gzipped', body: gzipSync(tsv) },
    { name: 'decoded by the server', body: new TextEncoder().encode(tsv) },
  ]
  for (const e of encodings) {
    it(`installs a ${e.name} response`, async () => {
      serve(e.body)
      await downloadLwin()
      expect(lwin).toMatchObject({ installed: meta('2026-02-01'), busy: false, failed: false })
      expect(await stored!.data.text()).toBe(tsv)
    })
  }

  it('fills the site and designation of the wines linked to a code', async () => {
    store.wines = [makeWine({ id: 'a', lwin: '1181812', designation: 'AOC' }), makeWine({ id: 'b', lwin: '1066553' }), makeWine({ id: 'c' })]
    serve(gzipSync(tsv))
    await downloadLwin()
    expect(store.wines.map((w) => [w.site, w.designation])).toEqual([
      ['Fourchaume', 'AOC'],
      ['', ''],
      ['', ''],
    ])
    expect(db.putWine).toHaveBeenCalledTimes(1)
    store.wines = []
  })

  it('removes a copy with missing rows', async () => {
    lwin.remote = meta('2026-02-01', 3)
    serve(gzipSync(tsv))
    await downloadLwin()
    expect(lwin).toMatchObject({ installed: null, busy: false, failed: true })
    expect(stored).toBeUndefined()
  })

  it('keeps the installed copy when an update fails', async () => {
    const previous = { meta: meta('2026-01-01'), data: new Blob([tsv]) }
    stored = previous
    lwin.installed = previous.meta
    serve(gzipSync('{"format":1}\nrow 1\n'))
    await downloadLwin()
    expect(lwin).toMatchObject({ installed: previous.meta, busy: false, failed: true })
    expect(stored).toBe(previous)
  })

  it('leaves the installed copy alone when the server fails', async () => {
    const previous = { meta: meta('2026-01-01'), data: new Blob([tsv]) }
    stored = previous
    serve(null, 500)
    await downloadLwin()
    expect(lwin).toMatchObject({ busy: false, failed: true })
    expect(stored).toBe(previous)
    expect(db.putLwin).not.toHaveBeenCalledWith(previous)
  })

  it('recovers from a failed first read', async () => {
    vi.mocked(db.getLwin).mockRejectedValueOnce(new Error('blocked'))
    serve(gzipSync(tsv))
    await downloadLwin()
    expect(lwin).toMatchObject({ busy: false, failed: true })
  })

  it('fails when the worker cannot start', async () => {
    crash = true
    serve(gzipSync(tsv))
    await downloadLwin()
    expect(lwin).toMatchObject({ installed: null, busy: false, failed: true })
    expect(stored).toBeUndefined()
  })
})

describe('removeLwin', () => {
  it('does not spawn a worker when none is running', async () => {
    await removeLwin()
    expect(db.deleteLwin).toHaveBeenCalledTimes(1)
    expect(workersSpawned).toBe(0)
    expect(lwin.busy).toBe(false)
  })

  it('skips removal while busy', async () => {
    lwin.busy = true
    await removeLwin()
    expect(db.deleteLwin).not.toHaveBeenCalled()
  })

  it('reloads a running worker and recovers after one fails', async () => {
    serve(gzipSync(tsv))
    await downloadLwin()
    expect(workersSpawned).toBe(1)

    crash = true
    await expect(removeLwin()).rejects.toThrow('failed to load')
    expect(lwin.busy).toBe(false)
    expect(lwin.installed).toBeNull()

    crash = false
    await downloadLwin()
    expect(workersSpawned).toBe(2)
    await expect(removeLwin()).resolves.toBeUndefined()
    expect(lwin.installed).toBeNull()
  })
})

describe('matchLwin', () => {
  it('short-circuits on an empty drafts list', async () => {
    await expect(matchLwin([], 5)).resolves.toEqual([])
    expect(db.getLwin).not.toHaveBeenCalled()
    expect(workersSpawned).toBe(0)
  })
})

describe('initLwin', () => {
  it('reads the installed copy again after a failed read', async () => {
    vi.mocked(db.getLwin).mockRejectedValueOnce(new Error('blocked')).mockRejectedValueOnce(new Error('blocked'))
    await expect(searchLwin('Krug', 5)).resolves.toEqual([])
    await expect(matchLwin([emptyDraft()], 5)).resolves.toEqual([[]])

    stored = { meta: meta('2026-01-01'), data: new Blob([tsv]) }
    await initLwin()
    expect(lwin.installed).toEqual(meta('2026-01-01'))
  })
})

describe('updateAvailable', () => {
  const cases = [
    { name: 'same copy', installed: meta('2026-02-01'), remote: meta('2026-02-01'), want: false },
    { name: 'newer date', installed: meta('2026-01-01'), remote: meta('2026-02-01'), want: true },
    { name: 'newer format, same date', installed: meta('2026-02-01'), remote: { ...meta('2026-02-01'), format: 2 }, want: true },
    { name: 'nothing installed', installed: null, remote: meta('2026-02-01'), want: false },
  ]
  for (const c of cases) {
    it(c.name, () => {
      Object.assign(lwin, { installed: c.installed, remote: c.remote })
      expect(updateAvailable()).toBe(c.want)
    })
  }
})

describe('checkRemote', () => {
  const cases = [
    { name: 'format 1', format: 1, want: true },
    { name: 'format 2', format: 2, want: true },
    { name: 'unknown format', format: 3, want: false },
  ]
  for (const c of cases) {
    it(c.name, async () => {
      const published = { ...meta('2026-02-01'), format: c.format }
      serve(JSON.stringify(published))
      await checkRemote()
      expect(lwin.remote).toEqual(c.want ? published : null)
    })
  }
})
