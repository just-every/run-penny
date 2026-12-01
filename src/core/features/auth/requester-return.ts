// Return visitors to the request or release where they started verification.
const key = 'penny_requester_return'
const portalDetail = /^\/portal\/(?:feedback|updates)\/[a-z0-9-]+$/
export function rememberReturn(path: string): void {
  try { if (portalDetail.test(path)) localStorage.setItem(key, path) } catch { /* storage unavailable: the page still works */ }
}
export function takeReturn(): string | null {
  try { const path = localStorage.getItem(key); localStorage.removeItem(key); return path && portalDetail.test(path) ? path : null } catch { return null }
}
