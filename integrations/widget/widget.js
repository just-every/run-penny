/** Mount a launcher without contacting the Penny installation until it opens. */
export function mountPennyWidget({
  origin, identify, metadata, label = 'Feedback', container = document.body, stylesheetUrl,
}) {
  const penny = new URL(origin)
  const loopback = penny.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(penny.hostname)
  if (penny.origin !== origin || (penny.protocol !== 'https:' && !loopback) || typeof identify !== 'function') {
    throw new TypeError('Provide the Penny origin and a signed identity callback.')
  }

  const host = document.createElement('div')
  const shadow = host.attachShadow({ mode: 'open' })
  const style = document.createElement('link')
  style.rel = 'stylesheet'
  style.href = stylesheetUrl ?? new URL('./widget.css', import.meta.url).href
  const launcher = document.createElement('button')
  launcher.type = 'button'
  launcher.className = 'launcher'
  launcher.hidden = true
  launcher.textContent = label
  launcher.setAttribute('aria-haspopup', 'dialog')
  launcher.setAttribute('aria-expanded', 'false')
  const panel = document.createElement('dialog')
  panel.setAttribute('aria-label', label)
  const closeButton = document.createElement('button')
  closeButton.type = 'button'
  closeButton.className = 'close'
  closeButton.textContent = 'Close feedback'
  closeButton.autofocus = true
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  panel.append(closeButton, status)
  style.addEventListener('load', () => { launcher.hidden = false }, { once: true })
  shadow.append(style, launcher, panel)
  container.append(host)

  let frame, timeout, opening, pageUrl
  function onMessage(event) {
    if (!panel.open || !frame || event.source !== frame.contentWindow || event.origin !== origin || event.data?.version !== 1) return
    if (event.data.type === 'penny-widget-close') panel.close()
    if (event.data.type !== 'penny-widget-ready' || opening.signal.aborted || status.hidden) return
    clearTimeout(timeout)
    status.hidden = true
    const { signal } = opening
    const context = { pageUrl, metadata }
    const target = event.source
    void Promise.resolve().then(() => identify(signal)).then(identity => {
      if (!signal.aborted) target.postMessage({ type: 'penny-widget-identity', version: 1, identity, context }, origin)
    }).catch(() => {
      if (!signal.aborted) target.postMessage({ type: 'penny-widget-identity', version: 1 }, origin)
    })
  }

  function open() {
    if (panel.open || !host.isConnected) return
    reset()
    opening = new AbortController()
    pageUrl = location.href
    status.textContent = 'Loading feedback…'
    status.hidden = false
    frame = document.createElement('iframe')
    frame.title = label + ' panel'
    frame.referrerPolicy = 'no-referrer'
    frame.setAttribute('credentialless', '')
    frame.src = new URL('/portal/widget', penny).href
    panel.showModal()
    launcher.setAttribute('aria-expanded', 'true')
    window.addEventListener('message', onMessage)
    timeout = setTimeout(() => { status.textContent = 'Feedback could not load. Close this panel and try again.' }, 15000)
    panel.append(frame)
  }

  function reset() {
    clearTimeout(timeout)
    opening?.abort()
    window.removeEventListener('message', onMessage)
    frame?.remove()
    frame = undefined
    launcher.setAttribute('aria-expanded', 'false')
  }

  launcher.addEventListener('click', open)
  closeButton.addEventListener('click', () => panel.close())
  panel.addEventListener('close', () => {
    if (!panel.open) { reset(); launcher.focus() }
  })

  return {
    open,
    close: () => panel.close(),
    destroy() { reset(); host.remove() },
  }
}
