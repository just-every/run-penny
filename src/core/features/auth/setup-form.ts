import { fontHead } from '@/core/ui/brand/font-head'
import { themeFrame } from '@/base/theme-frame'
import branding from '@/branding.json'
import { escapeHtml } from '@/core/shared/html'

export async function setupForm(base: Response, companyName: string, browserTimezone: boolean) {
  const frame = await themeFrame({ href: '/rer-theme.css', productName: companyName, accentColor: branding.accent })
  const headers = new Headers(base.headers)
  let timezoneField = ''
  if (browserTimezone) {
    const nonce = crypto.randomUUID()
    headers.set('content-security-policy', `${headers.get('content-security-policy')}; script-src 'nonce-${nonce}'`)
    timezoneField = `<input type="hidden" name="timezone" disabled><script nonce="${escapeHtml(nonce)}">
      const input = document.querySelector('[name=timezone]');
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (timezone) { input.value = timezone; input.disabled = false; }
    </script>`
  }
  const body = `<!doctype html><html lang="en"${frame.htmlClass}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Finish setup</title>${fontHead}${frame.head}</head><body><main>${frame.brand}<h1>Finish setup</h1><form method="post" action="/setup">${timezoneField}<button type="submit">Finish setup</button></form></main></body></html>`
  return new Response(body, { status: base.status, headers })
}
