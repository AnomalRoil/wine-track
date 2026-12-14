import { describe, expect, it } from 'vitest'
import type { FailureKind, Result } from './ai'
import type { CheckAnswer } from './checkAi'
import {
  afterReview,
  cancelRun,
  drive,
  markStale,
  newCheck,
  pauseRun,
  progress,
  requeueStale,
  resumeRun,
  scopeWines,
  startRun,
  wineHash,
  type CheckState,
  type Driver,
} from './checkRun'
import { makeWine } from './testing'

const answer = { issues: [] } as unknown as CheckAnswer
const ok: Result<CheckAnswer> = { ok: true, data: answer }
const fail = (kind: FailureKind, detail?: string): Result<CheckAnswer> => ({ ok: false, kind, detail })

interface Harness {
  saved: CheckState
  hashes: Map<string, string>
  texts: Map<string, string>
  asked: string[]
  sleeps: number[]
  active: boolean
  hides: number
  onSleep: () => void
  onCheck: (id: string) => void
  driver: Driver
}

/** A driver over an in-memory saved state, answering each wine from `answers` in turn, then with `ok`. */
function harness(ids: string[], answers: Record<string, Result<CheckAnswer>[]> = {}): Harness {
  let clock = 1
  const h: Harness = {
    saved: startRun(newCheck(0), ids, 'all', 'claude-sonnet-5-5', 1),
    hashes: new Map(ids.map((id) => [id, `h-${id}`])),
    texts: new Map(),
    asked: [],
    sleeps: [],
    active: true,
    hides: 0,
    onSleep: () => {},
    onCheck: () => {},
    driver: {
      state: () => h.saved,
      commit: async (s) => {
        h.saved = structuredClone(s)
      },
      check: async (id) => {
        h.asked.push(id)
        h.onCheck(id)
        return answers[id]?.shift() ?? ok
      },
      hash: (id) => h.hashes.get(id) ?? null,
      texts: async (id) => h.texts.get(id) ?? '',
      active: () => h.active,
      hides: () => h.hides,
      sleep: async (ms) => {
        h.sleeps.push(ms)
        h.onSleep()
      },
      now: () => ++clock,
    },
  }
  return h
}

describe('drive', () => {
  it('checks every queued wine in order, saving after each, then finishes', async () => {
    const h = harness(['a', 'b'])
    const commits: string[][] = []
    const commit = h.driver.commit
    h.driver.commit = async (s: CheckState) => {
      commits.push(s.run!.done)
      await commit(s)
    }
    await drive(h.driver)
    expect(h.asked).toEqual(['a', 'b'])
    expect(commits).toEqual([['a'], ['a', 'b']])
    expect(h.saved.run).toMatchObject({ status: 'done', queue: [], done: ['a', 'b'] })
    expect(h.saved.checked.a).toMatchObject({ hash: 'h-a', answer })
  })

  it('asks again for a wine whose photo text changed during its call, recording the text it read', async () => {
    const h = harness(['a'])
    h.texts.set('a', 'old')
    h.onCheck = () => {
      if (h.asked.length === 1) h.texts.set('a', 'new')
    }
    await drive(h.driver)
    expect(h.asked).toEqual(['a', 'a'])
    expect(h.saved.checked.a).toMatchObject({ hash: 'h-a', texts: 'new' })
  })

  it('stops after the current wine when paused, and resumes where it left off after a reload', async () => {
    const h = harness(['a', 'b', 'c'])
    h.onCheck = (id) => {
      if (id === 'a') h.saved = pauseRun(h.saved, 5)
    }
    await drive(h.driver)
    expect(h.saved.run).toMatchObject({ status: 'paused', done: ['a'], queue: ['b', 'c'] })
    // A reload reads the saved state back.
    const reloaded = harness([])
    reloaded.saved = resumeRun(structuredClone(h.saved), 6)
    for (const id of ['a', 'b', 'c']) reloaded.hashes.set(id, `h-${id}`)
    reloaded.onCheck = () => {}
    await drive(reloaded.driver)
    expect(reloaded.asked).toEqual(['b', 'c'])
    expect(reloaded.saved.run).toMatchObject({ status: 'done', done: ['a', 'b', 'c'] })
  })

  it('waits without pausing while the app is hidden', async () => {
    const h = harness(['a', 'b'])
    h.onCheck = () => (h.active = false)
    await drive(h.driver)
    expect(h.saved.run).toMatchObject({ status: 'running', queue: ['b'] })
  })

  it('keeps a wine whose call failed while the app was hidden first in the queue, and asks it again on return', async () => {
    for (const kind of ['offline', 'timeout', 'error'] as const) {
      const h = harness(['a', 'b'], { a: [fail(kind)] })
      h.onCheck = (id) => {
        if (id === 'a' && h.asked.length === 1) {
          h.hides++
          h.active = false
        }
      }
      await drive(h.driver)
      expect(h.saved.run).toMatchObject({ status: 'running', queue: ['a', 'b'], done: [], failed: [] })
      h.active = true
      await drive(h.driver)
      expect(h.asked).toEqual(['a', 'a', 'b'])
      expect(h.saved.run).toMatchObject({ status: 'done', done: ['a', 'b'], failed: [] })
    }
  })

  it('asks again a wine whose call failed while the app was hidden and is back in view', async () => {
    const h = harness(['a'], { a: [fail('offline')] })
    h.onCheck = () => h.hides++
    await drive(h.driver)
    expect(h.asked).toEqual(['a', 'a'])
    expect(h.saved.run).toMatchObject({ status: 'done', done: ['a'] })
  })

  it('stops after a backoff while the app is hidden, keeping the wine queued', async () => {
    const h = harness(['a'], { a: [fail('rate-limit')] })
    h.onSleep = () => (h.active = false)
    await drive(h.driver)
    expect(h.asked).toEqual(['a'])
    expect(h.saved.run).toMatchObject({ status: 'running', queue: ['a'] })
  })

  it('drops a wine deleted during a backoff and goes on', async () => {
    const h = harness(['a', 'b'], { a: [fail('rate-limit')] })
    h.onSleep = () => h.hashes.delete('a')
    await drive(h.driver)
    expect(h.asked).toEqual(['a', 'b'])
    expect(h.saved.run).toMatchObject({ status: 'done', done: ['b'], failed: [] })
  })

  it('asks again a wine edited during its call, for its current state', async () => {
    const h = harness(['a'])
    h.onCheck = () => {
      if (h.asked.length === 1) h.hashes.set('a', 'edited')
    }
    await drive(h.driver)
    expect(h.asked).toEqual(['a', 'a'])
    expect(h.saved.run).toMatchObject({ status: 'done', done: ['a'] })
    expect(h.saved.checked.a.hash).toBe('edited')
  })

  it('makes no further call once a save fails', async () => {
    const h = harness(['a', 'b'])
    h.driver.commit = async () => {
      throw new Error('quota')
    }
    await expect(drive(h.driver)).rejects.toThrow('quota')
    expect(h.asked).toEqual(['a'])
  })

  it('drops the answer that arrives after a cancel', async () => {
    const h = harness(['a', 'b'])
    h.onCheck = () => (h.saved = cancelRun(h.saved, 5))
    await drive(h.driver)
    expect(h.asked).toEqual(['a'])
    expect(h.saved.run).toMatchObject({ status: 'cancelled', queue: [], done: [] })
    expect(h.saved.checked).toEqual({})
  })

  it('stops the run when offline, keeping the wine queued', async () => {
    const h = harness(['a', 'b'], { a: [fail('offline')] })
    await drive(h.driver)
    expect(h.saved.run).toMatchObject({ status: 'stopped', stopReason: 'offline', queue: ['a', 'b'] })
  })

  it('backs off and retries rate limits and overload', async () => {
    const h = harness(['a'], { a: [fail('rate-limit'), fail('error', '529 Overloaded'), ok] })
    await drive(h.driver)
    expect(h.asked).toEqual(['a', 'a', 'a'])
    expect(h.sleeps).toEqual([10_000, 20_000])
    expect(h.saved.run).toMatchObject({ status: 'done', done: ['a'] })
  })

  it('records a wine as failed once the retries run out, and goes on', async () => {
    const h = harness(['a', 'b'], { a: Array.from({ length: 5 }, () => fail('rate-limit')) })
    await drive(h.driver)
    expect(h.saved.run).toMatchObject({ status: 'done', done: ['b'], failed: [{ wineId: 'a', reason: 'rate-limit' }] })
  })

  it('records other failures per wine', async () => {
    const h = harness(['a', 'b'], { a: [fail('unparseable')] })
    await drive(h.driver)
    expect(h.saved.run).toMatchObject({ failed: [{ wineId: 'a', reason: 'unparseable' }], done: ['b'] })
    expect(progress(h.saved.run!)).toEqual({ done: 2, total: 2 })
  })

  it('stops the run on an invalid key, keeping the wine queued', async () => {
    const h = harness(['a', 'b'], { a: [fail('auth')] })
    await drive(h.driver)
    expect(h.asked).toEqual(['a'])
    expect(h.saved.run).toMatchObject({ status: 'stopped', stopReason: 'auth', queue: ['a', 'b'] })
    h.saved = resumeRun(h.saved, 9)
    expect(h.saved.run).toMatchObject({ status: 'running', stopReason: null })
  })

  it('skips a wine deleted since it was queued', async () => {
    const h = harness(['a', 'b'])
    h.hashes.delete('a')
    await drive(h.driver)
    expect(h.asked).toEqual(['b'])
    expect(h.saved.run).toMatchObject({ status: 'done', done: ['b'] })
  })
})

describe('requeueStale', () => {
  it('queues again a wine edited since checked while the run is ongoing', async () => {
    const h = harness(['a', 'b'])
    h.onCheck = (id) => {
      if (id === 'b') h.saved = pauseRun(h.saved, 5)
    }
    await drive(h.driver)
    const hashes = new Map([['a', 'edited'], ['b', 'h-b']])
    const next = requeueStale(h.saved, hashes, 10)
    expect(next.run).toMatchObject({ queue: ['a'], done: ['b'] })
    expect(next.checked.a.hash).toBe('h-a')
  })

  it('leaves alone a wine an earlier run checked', async () => {
    const h = harness(['a'])
    await drive(h.driver)
    const next = startRun(h.saved, ['b'], 'unchecked', 'claude-sonnet-5-5', 10)
    expect(requeueStale(next, new Map([['a', 'edited'], ['b', 'h-b']]), 11)).toBe(next)
  })

  it('queues again a wine whose answer was marked stale', async () => {
    const h = harness(['a', 'b'])
    h.onCheck = (id) => {
      if (id === 'b') h.saved = pauseRun(h.saved, 5)
    }
    await drive(h.driver)
    const next = requeueStale(markStale(h.saved, ['a', 'gone'], 9), new Map([['a', 'h-a'], ['b', 'h-b']]), 10)
    expect(next.run).toMatchObject({ queue: ['a'], done: ['b'] })
  })

  it('leaves a finished run alone', async () => {
    const h = harness(['a'])
    await drive(h.driver)
    expect(requeueStale(h.saved, new Map([['a', 'edited']]), 10)).toBe(h.saved)
  })

  it('drops queued wines that were deleted', () => {
    const state = startRun(newCheck(0), ['a', 'b'], 'all', 'claude-sonnet-5-5', 1)
    expect(requeueStale(state, new Map([['b', 'x']]), 2).run!.queue).toEqual(['b'])
  })
})

describe('scopeWines', () => {
  const wines = [makeWine({ id: 'a' }), makeWine({ id: 'b' }), makeWine({ id: 'c' }), makeWine({ id: 'd', name: 'D' })]
  const checked = {
    c: { hash: wineHash(wines[2]), checkedAt: 1, answer },
    d: { hash: wineHash({ ...wines[3], name: 'Before' }), checkedAt: 1, answer },
  }
  const cases = [
    { scope: 'all', want: ['a', 'b', 'c', 'd'] },
    { scope: 'flagged', want: ['b'] },
    { scope: 'unchecked', want: ['a', 'b', 'd'] },
  ] as const
  for (const c of cases) {
    it(c.scope, () => {
      expect(scopeWines(wines, c.scope, new Set(['b']), checked)).toEqual(c.want)
    })
  }
})

describe('afterReview', () => {
  const state = (hash: string): CheckState => ({
    ...newCheck(0),
    checked: { a: { hash, checkedAt: 1, answer } },
    dismissed: { a: { hash: 'before', keys: ['old'] } },
  })

  it('keeps the answer and dismissals current for the wine as saved, adding the rejected rows', () => {
    const next = afterReview(state('before'), 'a', 'before', 'after', ['rejected'], 5)
    expect(next.checked.a.hash).toBe('after')
    expect(next.dismissed.a).toEqual({ hash: 'after', keys: ['old', 'rejected'] })
  })

  it('leaves an answer for another state stale', () => {
    expect(afterReview(state('older'), 'a', 'before', 'after', [], 5).checked.a.hash).toBe('older')
  })
})

describe('markStale', () => {
  it('makes the answers of the wines given stale, and nothing else', () => {
    const base = { ...newCheck(0), checked: { a: { hash: 'h-a', checkedAt: 1, answer }, b: { hash: 'h-b', checkedAt: 1, answer } } }
    const next = markStale(base, ['a', 'x'], 5)
    expect(next.checked.a.hash).not.toBe('h-a')
    expect(next.checked.b.hash).toBe('h-b')
    expect(markStale(next, ['a'], 6)).toBe(next)
  })
})

describe('wineHash', () => {
  it('changes with what a check reads, not with stock or tags', () => {
    const wine = makeWine()
    expect(wineHash({ ...wine, tags: ['x'], value: 3 })).toBe(wineHash(wine))
    expect(wineHash({ ...wine, region: 'Bordeaux' })).not.toBe(wineHash(wine))
    expect(wineHash({ ...wine, grapeShares: { a: 1, b: 2 } })).toBe(wineHash({ ...wine, grapeShares: { b: 2, a: 1 } }))
  })
})

describe('newCheck', () => {
  it('starts with no result', () => {
    expect(newCheck(9)).toEqual({ startedAt: 9, updatedAt: 9, checked: {}, dismissed: {}, run: null })
  })
})
