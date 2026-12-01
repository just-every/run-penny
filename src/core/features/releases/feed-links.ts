export const changelogPath = '/portal/updates'

export const changelogFeeds = [
  { name: 'RSS', href: `${changelogPath}/rss.xml`, type: 'application/rss+xml' },
  { name: 'Atom', href: `${changelogPath}/atom.xml`, type: 'application/atom+xml' },
] as const
