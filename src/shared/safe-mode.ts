// Safe mode (spec: 2026-12-21-page-components): no user-provided code or styles run in this browser until the
// reader leaves it. Entered with ?safemode=1, left with ?safemode=0 or the banner. The component runtime reads
// the same key (src/components/context.ts).

export const SAFE_MODE_KEY = 'myo:safemode'

/** Apply ?safemode=1/0 from the address; entering also removes any service worker (Myosotis registers none). */
export function applySafeModeParam(search: string) {
  const v = new URLSearchParams(search).get('safemode')
  try {
    if (v === '1') {
      localStorage.setItem(SAFE_MODE_KEY, '1')
      void navigator.serviceWorker?.getRegistrations().then(rs => rs.forEach(r => void r.unregister()))
    } else if (v === '0') localStorage.removeItem(SAFE_MODE_KEY)
  } catch { /* storage blocked: nothing to remember */ }
}

export function inSafeMode() {
  try { return localStorage.getItem(SAFE_MODE_KEY) === '1' } catch { return false }
}

export function leaveSafeMode() {
  try { localStorage.removeItem(SAFE_MODE_KEY) } catch { /* nothing stored */ }
}
