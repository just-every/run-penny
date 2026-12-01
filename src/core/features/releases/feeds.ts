import { changelogPath, type changelogFeeds } from './feed-links'
import type { ReleaseFeedEntry } from './public-read-repository'

const atomNamespace = 'http://www.w3.org/2005/Atom'
const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

function xml(value: string): string {
  return value
    // oxlint-disable-next-line no-control-regex -- XML 1.0 allows tab, LF and CR, but excludes other low control characters.
    .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/[&<>"']/g, character => entities[character]!)
    .replace(/\r/g, '&#13;')
}

function rssDescription(value: string): string {
  // Readers can interpret RSS descriptions as HTML. Escape the text for that
  // reader, then escape it again for the XML envelope.
  return xml(xml(value))
}

export function renderChangelogFeed(
  feed: (typeof changelogFeeds)[number],
  origin: string,
  brand: { name: string; description: string },
  releases: readonly ReleaseFeedEntry[],
): string {
  const page = new URL(changelogPath, origin).href
  const self = xml(new URL(feed.href, origin).href)
  const title = xml(`${brand.name} product updates`)
  const entries = releases.map(release => {
    const published = new Date(release.publishedAt)
    const updated = Math.max(published.getTime(), Date.parse(release.updatedAt))
    const url = xml(new URL(`${changelogPath}/${encodeURIComponent(release.slug)}`, origin).href)
    return { ...release, published, updated, url }
  })
  const lastUpdate = entries.reduce((latest, entry) => Math.max(latest, entry.updated), entries[0]?.updated ?? 0)
  const declaration = '<?xml version="1.0" encoding="UTF-8"?>'

  if (feed.name === 'RSS') {
    const items = entries.map(entry => `<item>
      <title>${xml(entry.title)}</title>
      <link>${entry.url}</link>
      <guid isPermaLink="true">${entry.url}</guid>
      <pubDate>${entry.published.toUTCString()}</pubDate>
      <description>${rssDescription(entry.body)}</description>
    </item>`)
    return `${declaration}
<rss version="2.0" xmlns:atom="${atomNamespace}"><channel>
  <title>${title}</title>
  <link>${xml(page)}</link>
  <description>${rssDescription(brand.description)}</description>
  <atom:link rel="self" type="${feed.type}" href="${self}"/>
  ${entries.length ? `<lastBuildDate>${new Date(lastUpdate).toUTCString()}</lastBuildDate>` : ''}
  ${items.join('\n  ')}
</channel></rss>`
  }

  const items = entries.map(entry => `<entry>
    <title>${xml(entry.title)}</title>
    <link rel="alternate" href="${entry.url}"/>
    <id>${entry.url}</id>
    <published>${entry.published.toISOString()}</published>
    <updated>${new Date(entry.updated).toISOString()}</updated>
    <content type="text">${xml(entry.body)}</content>
  </entry>`)
  return `${declaration}
<feed xmlns="${atomNamespace}">
  <title>${title}</title>
  <subtitle>${xml(brand.description)}</subtitle>
  <link rel="alternate" href="${xml(page)}"/>
  <link rel="self" type="${feed.type}" href="${self}"/>
  <id>${xml(page)}</id>
  <updated>${new Date(lastUpdate).toISOString()}</updated>
  <author><name>${xml(brand.name)}</name></author>
  ${items.join('\n  ')}
</feed>`
}
