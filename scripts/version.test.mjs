import { describe, expect, it } from 'vitest'
import { computeVersion, packageVersion } from './version.mjs'

function stubExec(responses) {
  return (args) => {
    const key = args.join(' ')
    if (!(key in responses)) throw new Error(`git failed: ${key}`)
    return responses[key]
  }
}

describe('computeVersion', () => {
  it('returns the exact v* tag when HEAD is tagged', () => {
    const exec = stubExec({
      'describe --tags --exact-match --match v*': 'v1.2.0\n',
    })
    expect(computeVersion(exec)).toBe('v1.2.0')
  })

  it('returns <tag>+<ahead> · <shortsha> when commits exist after a v* tag', () => {
    const exec = stubExec({
      'describe --tags --long --match v*': 'v1.2.0-5-gb24fce2\n',
    })
    expect(computeVersion(exec)).toBe('v1.2.0+5 · b24fce2')
  })

  it('preserves hyphens in prerelease tags when parsing git describe --long', () => {
    const exec = stubExec({
      'describe --tags --long --match v*': 'v1.2.0-rc.1-2-gabc1234',
    })
    expect(computeVersion(exec)).toBe('v1.2.0-rc.1+2 · abc1234')
  })

  it('returns v0.<commit-count> · <shortsha> when no v* tags exist', () => {
    const exec = stubExec({
      'rev-list --count HEAD': '442\n',
      'rev-parse --short HEAD': 'b24fce2\n',
    })
    expect(computeVersion(exec)).toBe('v0.442 · b24fce2')
  })

  it('falls back gracefully when git is unavailable', () => {
    const fail = () => {
      throw new Error('git not found')
    }
    expect(computeVersion(fail, () => packageVersion({ version: '1.4.0' }))).toBe('v1.4.0')
    expect(computeVersion(fail, () => packageVersion({ version: '0.0.0' }))).toBe('dev')
    expect(computeVersion(fail, () => packageVersion(null))).toBe('dev')
    expect(computeVersion(fail)).toBe('dev')
  })
})
