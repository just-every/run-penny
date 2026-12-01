// Return the customer to the portal page where they started verification.
const key = 'penny_requester_return'
const returnPath = /^\/portal\/(?:(?:feedback|updates)\/[a-z0-9-]+|roadmaps\/[a-z0-9-]+(?:\/items\/[a-z0-9-]+)?)$/
export function rememberReturn(path: string): void {
  try { if (returnPath.test(path)) localStorage.setItem(key, path) } catch { /* storage unavailable: the page still works */ }
}
export function takeReturn(): string | null {
  try { const path = localStorage.getItem(key); localStorage.removeItem(key); return path && returnPath.test(path) ? path : null } catch { return null }
}
