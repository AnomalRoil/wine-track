/** Whether a newer build than the running one is deployed, and when that was last checked. */
export const update = $state({ available: false, checkedAt: 0 })

/** The entry script a built index.html loads, e.g. "/assets/index-DqsSieeb.js"; null when there is none. */
export function entryScript(html: string): string | null {
  for (const match of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = match[1]
    if (/\btype=["']module["']/i.test(attrs)) {
      return /\bsrc=["']([^"']+)["']/i.exec(attrs)?.[1] ?? null
    }
  }
  return null
}

const MIN_INTERVAL_MS = 60_000
let checking = false

/**
 * Compares the deployed index.html with the running build. An installed app resumed from the
 * background never reloads its page, so this is how it learns about a deploy.
 */
export async function checkForUpdate(fetchPage = () => fetch(import.meta.env.BASE_URL, { cache: 'no-cache' })) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  const running = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src')
  if (!running || update.available || checking || Date.now() - update.checkedAt < MIN_INTERVAL_MS) return
  update.checkedAt = Date.now()
  checking = true
  try {
    const response = await fetchPage()
    if (!response.ok) return
    const deployed = entryScript(await response.text())
    update.available = deployed !== null && deployed !== running
  } catch {
    // Offline: the running build is the best there is.
  } finally {
    checking = false
  }
}
