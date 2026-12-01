import {html} from 'hono/html'

export const momentPromptPath = '/api/integrations/widget/prompt'
export const answerLimit = 2000
export const moments = {
  cancellation: {label: 'Cancellation', question: 'What led you to cancel?'},
  downgrade: {label: 'Downgrade', question: 'What led you to switch plans?'},
  'failed-search': {label: 'Failed search', question: 'What were you hoping to find?'},
  'feature-flag-exit': {label: 'Feature flag exit', question: 'What led you to stop using this feature?'},
}

export type Moment = keyof typeof moments

export function isMoment(value: string): value is Moment {
  return Object.hasOwn(moments, value)
}

export function promptPage(title: string, notice: string, status: number, form?: {
  parent: string
  prompt: string
  answer?: string
  error?: string
}) {
  const body = html`<!doctype html>
  <html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    * { box-sizing: border-box }
    body { margin: 0; padding: .75rem; font: 1rem/1.45 system-ui, sans-serif; background: #fffaf5; color: #2b211b }
    h1 { margin: 0; font-size: 1.35rem }
    p { margin: .5rem 0 .75rem }
    label { display: block; font-weight: 600 }
    textarea { display: block; margin: .25rem 0 .75rem; width: 100%; padding: .55rem; border: 1px solid #77665b; border-radius: .35rem; background: white; color: inherit; font: inherit; resize: vertical }
    button { min-height: 2.75rem; border: 0; border-radius: .4rem; padding: .5rem 1rem; background: #743b24; color: white; font: inherit; font-weight: 600; cursor: pointer }
    :focus-visible { outline: 2px solid #743b24; outline-offset: 2px }
  </style>
  </head><body><main>
  <h1>${title}</h1><p id="notice">${notice}</p>
  ${form ? html`<form method="post">
    <input type="hidden" name="parent" value="${form.parent}">
    <input type="hidden" name="prompt" value="${form.prompt}">
    ${form.error ? html`<p role="alert">${form.error}</p>` : ''}
    <label for="answer">Your feedback</label>
    <textarea id="answer" name="answer" rows="4" maxlength="${answerLimit}" aria-describedby="notice" required>${form.answer ?? ''}</textarea>
    <button type="submit">Send feedback</button>
  </form>` : ''}
  </main></body></html>`
  return new Response(body.toString(), {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
      'Referrer-Policy': 'same-origin',
      'X-Robots-Tag': 'noindex',
    },
  })
}
