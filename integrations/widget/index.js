// Copy this module into the host application's assets and import it there.
export function createPennyWidget({ origin }) {
  const installation = new URL(origin)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(installation.hostname)
  if (installation.origin !== origin || (installation.protocol !== 'https:' && !(loopback && installation.protocol === 'http:'))) {
    throw new TypeError('Use the exact Penny HTTPS origin (or HTTP loopback for local development).')
  }

  let activeDialog
  return {
    capture({ moment }) {
      if (!['cancellation', 'downgrade', 'failed-search', 'feature-flag-exit'].includes(moment)) {
        throw new TypeError('Unsupported Penny feedback moment.')
      }
      if (activeDialog) return

      const dialog = document.createElement('dialog')
      dialog.setAttribute('aria-label', 'Share feedback')
      Object.assign(dialog.style, {
        width: 'min(26rem, calc(100% - 2rem))',
        maxWidth: 'none',
        boxSizing: 'border-box',
        padding: '0.5rem',
        border: '1px solid #cbbcaf',
        borderRadius: '0.75rem',
        background: '#fffaf5',
        color: '#2b211b',
      })

      const close = document.createElement('button')
      close.type = 'button'
      close.textContent = 'Close feedback'
      Object.assign(close.style, {
        display: 'block',
        marginInlineStart: 'auto',
        minHeight: '2.75rem',
      })
      close.addEventListener('click', () => dialog.close())

      const frame = document.createElement('iframe')
      frame.title = 'Penny feedback prompt'
      frame.referrerPolicy = 'origin'
      frame.setAttribute('sandbox', 'allow-forms allow-same-origin')
      Object.assign(frame.style, {
        display: 'block',
        width: '100%',
        height: '20rem',
        border: '0',
      })

      const prompt = new URL('/api/integrations/widget/prompt', installation)
      prompt.searchParams.set('moment', moment)
      frame.src = prompt.href
      dialog.append(close, frame)
      dialog.addEventListener('close', () => {
        dialog.remove()
        if (activeDialog === dialog) activeDialog = undefined
      }, { once: true })
      document.body.append(dialog)
      dialog.showModal()
      activeDialog = dialog
    },
  }
}
