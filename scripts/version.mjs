import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

function runGit(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
}

export function packageVersion(pkg) {
  const version = typeof pkg?.version === 'string' ? pkg.version.trim() : ''
  if (!version || version === '0.0.0') return 'dev'
  return version.startsWith('v') ? version : `v${version}`
}

function defaultFallback() {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    return packageVersion(pkg)
  } catch {
    return 'dev'
  }
}

/**
 * Computes an automatic app version from git metadata with zero manual bumps:
 * - Exact `v*` tag on HEAD: `<tag>` (e.g. `v1.2.0`)
 * - Commits ahead of a `v*` tag: `<tag>+<ahead> · <shortsha>`
 * - No `v*` tags: `v0.<commit-count> · <shortsha>`
 * - Git unavailable: `package.json` version (if non-zero) or `dev`
 */
export function computeVersion(exec = runGit, fallback = defaultFallback) {
  const run = (args) => {
    try {
      const out = exec(args)
      return typeof out === 'string' ? out.trim() : ''
    } catch {
      return ''
    }
  }

  const exact = run(['describe', '--tags', '--exact-match', '--match', 'v*'])
  if (exact) return exact

  const described = run(['describe', '--tags', '--long', '--match', 'v*'])
  if (described) {
    const m = described.match(/^(.+)-(\d+)-g([0-9a-f]+)$/)
    if (m) {
      const [, tag, ahead, sha] = m
      return Number(ahead) > 0 ? `${tag}+${ahead} · ${sha}` : tag
    }
  }

  const count = run(['rev-list', '--count', 'HEAD'])
  const sha = run(['rev-parse', '--short', 'HEAD'])
  if (/^\d+$/.test(count) && sha) return `v0.${count} · ${sha}`

  return typeof fallback === 'function' ? fallback() : fallback
}
