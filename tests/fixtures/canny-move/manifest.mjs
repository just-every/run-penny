// What the agent writes after asking its two questions: the saved pages as they
// are, and the settings a person read off the Canny screens.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const versions = { boards: 'v1', tags: 'v1', posts: 'v1', users: 'v2', votes: 'v2', comments: 'v2' }
const read = (folder, name) => JSON.parse(readFileSync(join(folder, name), 'utf8'))

export function manifest(folder, namespace = 'fernlight-canny') {
  const screens = read(folder, 'canny-screens.json'), boards = read(folder, 'boards.json').boards
  const byUrl = Object.fromEntries(boards.map(board => [board.urlName, board.id]))
  return {
    namespace, ...(screens.etaPublic ? { publicEta: true } : {}),
    statuses: { open: 'open', 'under review': 'under_review', 'needs info': 'under_review', planned: 'planned', 'in progress': 'in_progress', complete: 'shipped', closed: 'declined' },
    internalStatuses: { 'needs info': { name: 'Needs info', showPublicLabel: true } },
    boardPolicies: Object.fromEntries(Object.entries(screens.boards).map(([url, board]) => [byUrl[url], {
      postingPolicy: board.posting === 'team' ? 'operators' : 'requesters', commentsAllowed: board.comments,
      showVoteCounts: board.voteCounts, showVoters: board.voters, anonymousRequesters: board.anonymous,
    }])),
    roadmap: {
      boardIds: screens.roadmap.boards.map(url => byUrl[url]), shippedDays: null,
      columns: [['under_review', 'Under review'], ['planned', 'Planned'], ['in_progress', 'In progress'], ['shipped', 'Complete']]
        .map(([status, label]) => ({ status, label, visible: status === 'shipped' ? screens.roadmap.columns.includes('complete') : screens.roadmap.columns.includes(status.replace('_', ' ')) })),
    },
    files: readdirSync(folder).filter(name => versions[name.replace(/[-.].*/, '')]).sort()
      .map(name => ({ name, path: name, kind: name.replace(/[-.].*/, ''), version: versions[name.replace(/[-.].*/, '')] })),
  }
}

/** The manifest with its files read in: what the owner's preview receives. */
export function source(folder, namespace) {
  const { files, ...rest } = manifest(folder, namespace)
  return { ...rest, files: files.map(({ path, ...file }) => ({ ...file, base64: readFileSync(join(folder, path)).toString('base64') })) }
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? '')).href) {
  const [folder] = process.argv.slice(2)
  if (!folder) throw new Error('Usage: node manifest.mjs FOLDER')
  writeFileSync(join(folder, 'source.json'), JSON.stringify(manifest(folder), null, 1) + '\n', { mode: 0o600 })
}
