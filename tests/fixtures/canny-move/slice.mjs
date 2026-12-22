import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { account } from './generate.mjs'

const parse = (files, kind, collection) => [...files].filter(([name]) => name === kind + '.json' || name.startsWith(kind + '-')).flatMap(([, text]) => JSON.parse(text)[collection])

/** A small part of the same account that keeps one of everything that goes wrong, for a test that has to finish soon. */
export async function writeSlice(folder) {
  const { files, truth } = account(), posts = parse(files, 'posts', 'posts'), votes = parse(files, 'votes', 'items'), comments = parse(files, 'comments', 'items')
  const first = (count, test) => posts.filter(test).slice(0, count).map(post => post.id)
  const again = votes.filter((vote, index) => votes.findIndex(other => other.id === vote.id) !== index).slice(0, 4).map(vote => vote.post.id)
  const wanted = new Set([...first(10, post => post.eta), ...truth.scoreGaps.slice(0, 5).map(gap => gap.id), ...truth.scoreGaps.slice(-1).map(gap => gap.id), ...again,
    ...first(3, post => !post.details), ...first(2, post => !post.author), ...first(2, post => post.mergeHistory.length), ...first(2, post => post.status === 'complete'), ...first(1, post => post.status === 'needs info'),
    ...comments.filter(comment => !comment.value).slice(0, 2).map(comment => comment.post.id)])
  // The post with hundreds of votes would take most of the time and prove nothing new.
  for (const post of posts) if (post.score > 100) wanted.delete(post.id)
  const kept = row => wanted.has(row.post.id), used = new Set([...votes.filter(kept).map(vote => vote.voter.id), ...comments.filter(kept).map(comment => comment.author.id), ...posts.filter(post => wanted.has(post.id)).map(post => post.author?.id)])
  const pages = {
    'boards.json': { boards: parse(files, 'boards', 'boards') }, 'tags-001.json': { tags: parse(files, 'tags', 'tags'), hasMore: false },
    'users-001.json': { users: parse(files, 'users', 'users').filter(user => used.has(user.id)), hasNextPage: false, cursor: null },
    'posts-001.json': { posts: posts.filter(post => wanted.has(post.id)), hasMore: false },
    'votes-001.json': { items: votes.filter(kept), hasNextPage: false, cursor: null }, 'comments-001.json': { items: comments.filter(kept), hasNextPage: false, cursor: null },
  }
  await mkdir(folder, { recursive: true, mode: 0o700 })
  for (const name of ['promises.csv', 'canny-screens.json']) await writeFile(join(folder, name), files.get(name), { mode: 0o600 })
  for (const [name, page] of Object.entries(pages)) await writeFile(join(folder, name), JSON.stringify(page), { mode: 0o600 })
  return { posts: pages['posts-001.json'].posts, votes: pages['votes-001.json'].items, comments: pages['comments-001.json'].items, users: pages['users-001.json'].users, boards: pages['boards.json'].boards }
}
