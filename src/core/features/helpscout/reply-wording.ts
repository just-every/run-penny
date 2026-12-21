import { NativeError } from '../auth/native-tokens'

export const replyLimit = 4000
export const escapeText = (body: string) => body.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// Use the same UTF-16 budget as the signed tool, including entity expansion
// in Help Scout's text field. Reject ill-formed Unicode before serialization.
export function fitsReply(body: string) {
  return !/[\0\uD800-\uDFFF]/u.test(body) && escapeText(body).length <= replyLimit
}

interface PublicUpdate {
  title: string; status: string; wording: string | null; publicEta: string | null
}

export function replyWording(update: PublicUpdate, url: string, include?: number[]) {
  const heading = `Update on “${update.title}”: ${update.status.replaceAll('_', ' ')}.`
  const full = [heading, update.wording, url].filter(Boolean).join('\n\n')
  if (!include && fitsReply(full)) return { full, suggested: full, shortening: null }

  // The status and link stand alone. Only the manager can choose prose,
  // and only whole public paragraphs in source order, including repeats.
  const parts = (update.wording ?? '').split(/\r?\n(?:[ \t]*\r?\n)+/u)
    .filter(text => text.trim()).map((text, i) => ({ number: i + 1, text }))
  const selected = new Set(include)
  if (selected.size !== (include?.length ?? 0) || include?.some(n => !parts[n - 1]))
    throw new NativeError('invalid_arguments', 400)
  const paragraphs = parts.filter(part => selected.has(part.number)).map(part => part.text)
  // An old estimate can survive a status change. Don't project it forward
  // once the request is resolved.
  const eta = update.publicEta && !['shipped', 'declined'].includes(update.status)
    ? `Public estimate: ${update.publicEta}.` : null
  const body = [heading, eta, ...paragraphs, url].filter(Boolean).join('\n\n')
  const shortening = {
    parts, include: include ?? [], originalLength: full.length, originalEscapedLength: escapeText(full).length,
    length: body.length, escapedLength: escapeText(body).length, limit: replyLimit,
  }
  const suggested = fitsReply(body) && (body.length < full.length || shortening.escapedLength < shortening.originalEscapedLength)
    ? body : null
  return { full, suggested, shortening }
}
