import { NativeError } from '../auth/native-tokens'

export const replyLimit = 4000
export const escapeText = (body: string) => body.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// Use the same UTF-16 budget as the signed tool, including entity expansion
// in Help Scout's text field. Reject ill-formed Unicode before serialization.
export function fitsReply(body: string) {
  return !/[\0\uD800-\uDFFF]/u.test(body) && escapeText(body).length <= replyLimit
}

// Lock concrete amounts, constraints, timing and actions even in the
// middle of the update. These English cues aid review. The original is
// always shown to the manager because prose can qualify a claim implicitly.
const qualifications = [
  /\p{N}|n['’]t\b|\b(no|not|none|never|cannot|without|except\w*|exclud\w*|only|limited|limits?|restrict\w*|require\w*)\b/iu,
  /\b(must|need\w*|eligib\w*|unless|if|when|until|before|after|once|while|still|yet|but|however|although|instead|pending)\b/i,
  /\b(may|might|could|should|will|plan\w*|beta|preview|pilot|gradual\w*|rollout|rolling|available|access|support\w*|unavailable)\b/i,
  /\b(delay\w*|remain\w*|partial\w*|some|currently|first|warning|important|caveat\w*|depend\w*|expect\w*|estimate\w*|target\w*)\b/i,
  /\b(starting|ends?|deadline|through|during|soon|later|today|tomorrow|next|free|paid|pro|enterprise|admin\w*|applies)\b/i,
  /\b(please|enable\w*|disable\w*|choose|select|click|contact|upgrade|install|opt[ -]in|opt[ -]out)\b/i,
]

function statements(wording: string) {
  const parts: string[] = []
  const sentences = new Intl.Segmenter('en', { granularity: 'sentence' })
  let pending = '', previous = ''
  for (const { segment } of sentences.segment(wording)) {
    pending += segment
    // A line break alone can separate a heading, list or condition from
    // its object. Keep it attached, and never split within a sentence.
    if (!/[.!?。！？]["'”’)]*\s*$/u.test(segment)) continue
    const text = pending.trim()
    pending = ''
    if (text === previous) continue
    previous = text
    // Keep a dependent qualification with the statement it refers to.
    if (parts.length && /^(this|that|these|those|it|they|however|except|but)\b/i.test(text))
      parts[parts.length - 1] += ' ' + text
    else parts.push(text)
  }
  if (pending.trim()) parts.push(pending.trim())
  return [...new Set(parts)].map((text, i) => ({
    number: i + 1, text,
    required: !i || text === parts.at(-1) || qualifications.some(pattern => pattern.test(text)),
  }))
}

interface PublicUpdate {
  title: string; status: string; wording: string | null; publicEta: string | null
}

export function replyWording(update: PublicUpdate, url: string, include?: number[]) {
  const heading = `Update on “${update.title}”: ${update.status.replaceAll('_', ' ')}.`
  const full = [heading, update.wording, url].filter(Boolean).join('\n\n')
  if (!include && fitsReply(full)) return { full, suggested: full, shortening: null }

  const parts = statements(update.wording ?? '')
  const extra = new Set(include)
  if (extra.size !== (include?.length ?? 0) || include?.some(n => parts[n - 1]?.required !== false))
    throw new NativeError('invalid_arguments', 400)
  const kept = parts.filter(part => part.required || extra.has(part.number))
  const text = kept.map(part => part.text).join('\n')
  const eta = update.publicEta ? `Public estimate: ${update.publicEta}.` : null
  const body = [heading, eta, text, url].filter(Boolean).join('\n\n')
  const shortening = {
    parts, include: include ?? [], originalLength: full.length, originalEscapedLength: escapeText(full).length,
    length: body.length, escapedLength: escapeText(body).length, limit: replyLimit,
  }
  const suggested = text && fitsReply(body) && body.length < full.length ? body : null
  return { full, suggested, shortening }
}
