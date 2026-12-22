#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { cannyId, day, iso, now, random } from './random.mjs'
import { company, promises, settings, habits } from './story.mjs'
import { people } from './people.mjs'
import { feedback } from './feedback.mjs'

/** Fernlight's whole Canny account as the pages that Canny's API returns. README.md names the source of each shape. */
export function account() {
  const r = random(20261221), { users, companies } = people(r), told = feedback(r, users), files = new Map()
  const cursor = page => Buffer.from(`${cannyId('cursor', page)}_${page}`).toString('base64')
  const save = (kind, version, collection, rows, limit) => {
    for (let page = 0; page * limit < Math.max(1, rows.length); page++) {
      const more = (page + 1) * limit < rows.length, items = rows.slice(page * limit, (page + 1) * limit)
      const body = version === 'v2' ? { [collection]: items, hasNextPage: more, cursor: more ? cursor(kind + page) : null } : { [collection]: items, hasMore: more }
      files.set(`${kind}-${String(page + 1).padStart(3, '0')}.json`, JSON.stringify(body))
    }
  }
  const newest = rows => [...rows].sort((a, b) => b.created.localeCompare(a.created) || a.id.localeCompare(b.id))
  files.set('boards.json', JSON.stringify({ boards: told.boards }))
  save('categories', 'v1', 'categories', newest(told.categories), 100)
  save('tags', 'v1', 'tags', newest(told.tags), 100)
  save('posts', 'v1', 'posts', newest(told.posts), 100)
  save('users', 'v2', 'users', newest(users), 100)
  save('companies', 'v2', 'companies', newest(companies), 100)
  save('votes', 'v2', 'items', newest(told.votes), 100)
  save('comments', 'v2', 'items', newest(told.comments), 100)
  save('status_changes', 'v2', 'items', newest(told.changes), 100)
  save('entries', 'v1', 'entries', changelog(told), 100)
  files.set('promises.csv', '\uFEFFPost;Customer;Gym;Promised for;Written by\r\n' + promises.map(item => `${item.title};${item.customer};${item.gym};${item.due};${item.gym.startsWith('Granite') ? 'Isabelle' : 'Dev'}`).join('\r\n') + '\r\n')
  files.set('canny-screens.json', JSON.stringify({ note: 'Read by a person from the Canny settings screens. No export carries these.', ...settings, habits }, null, 1))
  return { files, truth: { ...told.truth, posts: told.posts, votes: told.votes, users } }
}
function changelog({ posts }) {
  const done = posts.filter(row => row.status === 'complete' && !row.board.name.startsWith('Enterprise'))
  return Array.from({ length: 24 }, (_, index) => {
    const linked = done.slice(index * 2, index * 2 + 2), created = iso(now - (index * 28 + 6) * day), draft = index === 0
    const title = draft ? 'Winter update' : `What is new, ${created.slice(0, 7)}`
    return { id: cannyId('entry', index), created, audienceSegments: [], labels: [], lastSaved: created, markdownDetails: linked.map(row => `**${row.title}** is live.`).join('\n\n'), plaintextDetails: linked.map(row => `${row.title} is live.`).join('\n\n'),
      posts: linked.map(({ id, title: name, status, score, url, board }) => ({ id, title: name, status, score, url, board })), publishedAt: draft ? null : created, reactions: { like: index % 7 }, scheduledFor: null, status: draft ? 'draft' : 'published', title, types: ['new'], url: `${company.canny}/changelog/${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` }
  })
}
export async function writeAccount(folder) {
  const { files, truth } = account()
  await mkdir(folder, { recursive: true, mode: 0o700 })
  await Promise.all([...files].map(([name, text]) => writeFile(join(folder, name), text, { mode: 0o600 })))
  return { files: files.size, bytes: [...files.values()].reduce((sum, text) => sum + Buffer.byteLength(text), 0), sha256: digest(files), truth }
}
export const digest = files => createHash('sha256').update([...files].map(([name, text]) => `${name} ${createHash('sha256').update(text).digest('hex')}\n`).sort().join('')).digest('hex')
if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? '')).href) {
  const { truth, ...written } = await writeAccount(resolve(process.argv[2] ?? 'canny-fernlight'))
  console.log(JSON.stringify({ ...written, posts: truth.posts.length, votes: truth.votes.length, users: truth.users.length, promised: truth.promised.length, merged: truth.merged.length, scoreGaps: truth.scoreGaps.length }))
}
