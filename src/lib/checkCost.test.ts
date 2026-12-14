import { describe, expect, it } from 'vitest'
import { estimateCost, PRICES, promptChars } from './checkCost'
import { checkPrompt, checkSystem } from './checkAi'
import { makeWine } from './testing'

describe('estimateCost', () => {
  const prompt = { low: 700, high: 700 }
  const cases = [
    { name: 'nothing to check', model: 'claude-sonnet-5-5', prompts: [], want: { low: 0, high: 0 } },
    // low: (200 + 2,000) input + 1,500 output tokens, 1 search, 1,000 cached instructions written; high: 5 searches, nothing cached.
    { name: 'one wine', model: 'claude-sonnet-5-5', prompts: [prompt], want: { low: 0.0319, high: 0.2324 } },
    { name: 'a second wine reads the instructions from the cache', model: 'claude-sonnet-5-5', prompts: [prompt, prompt], want: { low: 0.0614, high: 0.4648 } },
    { name: 'Opus costs twice the tokens', model: 'claude-opus-5-5', prompts: [prompt], want: { low: 0.0538, high: 0.4148 } },
  ] as const
  for (const c of cases) {
    it(c.name, () => {
      const got = estimateCost(c.model, 3500, c.prompts)
      expect(got.low).toBeCloseTo(c.want.low, 4)
      expect(got.high).toBeCloseTo(c.want.high, 4)
    })
  }

  it('prices every model the app offers', () => {
    for (const price of Object.values(PRICES)) expect(price.cacheRead).toBeLessThan(price.input)
  })
})

describe('promptChars', () => {
  it('measures the question, with short or full photo texts', () => {
    const wine = makeWine({ photoIds: ['a', 'b', 'c', 'd'] })
    const base = checkPrompt(wine, [], []).length
    expect(promptChars(wine, [])).toEqual({ low: base + 1200, high: base + 6000 })
  })
})

describe('checkSystem', () => {
  it('is the same for every wine, so it can be cached', () => {
    expect(checkSystem('fr')).toContain('one short sentence in\n  French')
    expect(checkSystem('fr')).not.toContain('<wine>')
  })

  it('does not ask for the market value, which a check never proposes', () => {
    expect(checkSystem('en')).not.toMatch(/market price|auction|perBottle/)
  })
})

describe('checkPrompt', () => {
  it('gives the record, cleaned, and what the local checks flagged', () => {
    const prompt = checkPrompt(makeWine({ name: 'Clos <b>', vintage: null, drinkFrom: 2020 }), ['Back label'], [
      { reason: 'vintage-missing', field: 'vintage', severity: 'low', current: '', fix: null },
    ])
    expect(prompt).toContain('name: Clos b\n')
    expect(prompt).toContain('window: 2020–?\npeak: \n')
    expect(prompt).toContain('<label-text>\n[photo 1]\nBack label')
    expect(prompt).toContain("The app's own checks flagged:\n- vintage: vintage-missing")
  })

  it('gives the peak years with the window', () => {
    const prompt = checkPrompt(makeWine({ drinkFrom: 2024, peakFrom: 2028, peakUntil: 2032, drinkUntil: 2040 }), [], [])
    expect(prompt).toContain('window: 2024–2040\npeak: 2028–2032\n')
  })
})
