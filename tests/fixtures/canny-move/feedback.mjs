import { cannyId, day, iso, now } from './random.mjs'
import { asks, boards as boardStories, categories as categoryNames, company, foreign, promises, reasons, tags as tagNames, topics } from './story.mjs'
import { shortUser } from './people.mjs'

const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const urlName = title => title.normalize('NFKD').replace(/[^\w ]/g, '').toLowerCase().trim().replace(/\s+/g, '-').slice(0, 60)
const admin = `${company.canny}/admin`
export function structure() {
  const boards = boardStories.map(({ posts, ...board }) => ({ id: cannyId('board', board.urlName), created: board.created, isPrivate: board.isPrivate, name: board.name, postCount: posts, privateComments: board.privateComments, url: `${admin}/board/${board.urlName}`, urlName: board.urlName }))
  const short = board => ({ created: board.created, id: board.id, name: board.name, postCount: board.postCount, url: board.url })
  const categories = [], tags = []
  for (const board of boards) {
    const category = (name, parentID) => {
      const row = { id: cannyId('category', board.urlName + name), board: short(board), created: iso(Date.parse(board.created) + day), name, parentID, postCount: 0, url: `${board.url}?category=${urlName(name)}` }
      categories.push(row); return row
    }
    for (const entry of categoryNames[board.urlName]) {
      const [name, children] = [entry].flat(1), parent = category(name, null)
      for (const child of children ?? []) category(child, parent.id)
    }
    for (const name of tagNames[board.urlName]) tags.push({ id: cannyId('tag', board.urlName + name), board: short(board), created: iso(Date.parse(board.created) + 3 * day), name, postCount: 0, url: `${board.url}?tags=${urlName(name)}` })
  }
  return { boards, categories, tags, short }
}
const inBoard = (list, board) => list.filter(item => item.board.id === board.id)
export function feedback(r, users) {
  const { boards, categories, tags, short } = structure(), team = users.filter(user => user.isAdmin), customers = users.filter(user => !user.isAdmin)
  const posts = [], votes = [], comments = [], changes = [], truth = { scoreGaps: [], promised: [], merged: [] }, titles = new Set()
  const category = row => row && ({ id: row.id, name: row.name, parentID: row.parentID, postCount: row.postCount, url: row.url })
  const post = (board, key, { title, details, status, author, created, eta = null, owner = null }) => {
    const choices = inBoard(categories, board), picked = choices.length && r.chance(.85) ? r.pick(choices) : null, labels = r.chance(.35) ? r.sample(inBoard(tags, board), r.int(1, 2)) : []
    if (picked) picked.postCount++
    for (const label of labels) label.postCount++
    const row = { id: cannyId('post', key), author: shortUser(author), board: short(board), by: null, category: category(picked), commentCount: 0, created, clickup: { linkedTasks: [] },
      customFields: r.chance(.1) ? [{ id: cannyId('field', 'effort'), name: 'Estimated effort', value: r.int(1, 9) + ' weeks' }] : [], details, eta, imageURLs: r.chance(.12) ? [`https://canny.io/images/${cannyId('image', key)}.png`] : [],
      idea: null, jira: { linkedIssues: r.chance(.1) ? [{ id: String(r.int(1000, 9999)), key: 'FL-' + r.int(10, 999), url: 'https://fernlight.atlassian.net/browse/FL-1' }] : [] }, linear: { linkedIssueIDs: [] }, mergeHistory: [], owner: shortUser(owner), roadmaps: [], score: 0, status, statusChangedAt: created,
      tags: labels.map(({ id, name, postCount, url }) => ({ id, name, postCount, url })), title, url: `${board.url}/p/${urlName(title) || 'post-' + key}` }
    posts.push(row); titles.add(title)
    return row
  }
  const brief = row => ({ category: row.category, commentCount: row.commentCount, eta: row.eta, id: row.id, imageURLs: row.imageURLs, jira: row.jira, linear: row.linear, score: row.score, status: row.status, tags: row.tags, title: row.title, url: row.url })
  const vote = (row, voter, extra = {}) => { votes.push({ id: cannyId('vote', votes.length), board: row.board, by: null, created: iso(Math.min(now - 60000, Date.parse(row.created) + r.int(0, 500) * day * r.next())), post: row, voter: shortUser(voter), votePriority: 'No priority', zendeskTicket: null, ...extra }); row.score++ }
  const comment = (row, author, value, extra = {}) => {
    const item = { id: cannyId('comment', comments.length), author: shortUser(author), board: row.board, created: iso(Math.min(now - 60000, Date.parse(row.created) + r.int(1, 300) * day * r.next())), imageURLs: [], internal: false, likeCount: 0, mentions: [], parentID: null, post: row, private: false, reactions: {}, status: null, value, ...extra }
    comments.push(item); row.commentCount++
    return item
  }
  const change = (row, status, at, value) => { changes.push({ id: cannyId('change', changes.length), changeComment: value ? { value, imageURLs: [] } : null, changer: shortUser(r.pick(team)), created: iso(at), post: row, status }); row.statusChangedAt = iso(at) }

  for (const board of boards) {
    for (const promise of promises.filter(item => (item.board ?? 'feature-requests') === board.urlName)) {
      const due = new Date(promise.due), customer = customers.find(user => user.name === promise.customer)
      const row = post(board, 'promise-' + promise.title, { title: promise.title, details: 'We asked for this at our last review. ' + r.pick(reasons), status: promise.status, author: customer, created: iso(now - r.int(120, 400) * day), eta: `${months[due.getUTCMonth()]} ${due.getUTCFullYear()}`, owner: team[2] })
      vote(row, customer, { votePriority: 'Must have' })
      comment(row, team[1], `Promised to ${promise.customer} at ${promise.gym} by ${promise.due.slice(0, 10)}.`, { internal: true })
      change(row, promise.status, now - r.int(10, 60) * day, 'This is on its way.')
      truth.promised.push({ id: row.id, ...promise })
    }
    while (inBoard(posts, board).length < board.postCount) {
      const n = posts.length, topic = r.pick(topics); let title = r.pick(asks).replace('{t}', topic)
      if (titles.has(title) && !r.chance(.04)) continue
      const created = now - r.int(1, Math.floor((now - Date.parse(board.created)) / day)) * day + r.int(0, day - 1), age = now - created
      const status = age < 60 * day ? r.pick(['open', 'open', 'open', 'under review']) : r.pick(['open', 'open', 'open', 'open', 'under review', 'needs info', 'planned', 'in progress', 'complete', 'complete', 'closed'])
      const details = r.chance(.07) ? '' : r.chance(.12) ? r.pick(foreign).replace('{t}', topic) : `${r.pick(reasons)} ${r.pick(reasons)}\n\nThis is about ${topic}.`
      // Canny keeps the post of a deleted account when others voted on it, and its author is then null.
      const row = post(board, n, { title, details, status, author: n % 199 === 17 ? null : r.pick(customers), created: iso(created), owner: r.chance(.2) ? r.pick(team) : null })
      if (status !== 'open') change(row, status, created + age * r.next(), { complete: 'This is live. Thank you for asking for it.', closed: 'We have decided against this, because it would slow the front desk down for everyone else.' }[status])
    }
  }
  for (const row of posts) {
    const board = boards.find(item => item.id === row.board.id), taken = new Set(votes.filter(item => item.post === row).map(item => item.voter.id)), owned = row.author?.id
    if (owned && !taken.has(owned)) { vote(row, users.find(user => user.id === owned)); taken.add(owned) }
    const many = row === posts[12] ? 412 : Math.floor(r.next() ** 3 * 34) + (row.status === 'open' ? 0 : 2)
    for (const voter of r.sample(customers, many).filter(user => !taken.has(user.id))) vote(row, voter, r.chance(.08) ? { by: shortUser(team[1]), votePriority: r.pick(['Nice to have', 'Important', 'Must have']) } : {})
    for (let index = row === posts[12] ? 48 : r.int(0, board.isPrivate ? 1 : 3); index > 0; index--) {
      const top = comment(row, r.pick(customers), r.pick(reasons))
      if (r.chance(.3)) comment(row, r.pick(team), 'Thank you. We have added this to our notes.', { parentID: top.id, created: iso(Math.min(now - 1000, Date.parse(top.created) + 3600000)) })
      if (r.chance(.1)) comment(row, team[1], 'Asked again on the phone. Renewal in spring.', { internal: true })
    }
  }
  mess({ r, posts, votes, customers, comment, truth, boards })
  return { boards, categories, tags, posts, votes: votes.map(item => ({ ...item, post: brief(item.post) })), comments: comments.map(item => ({ ...item, post: brief(item.post) })),
    changes: changes.map(item => ({ ...item, post: { ...brief(item.post), author: item.post.author, board: item.post.board } })), truth }
}
/** What a real account carries after seven years. */
function mess({ r, posts, votes, customers, comment, truth, boards }) {
  // Something large: one post holds a pasted log, 412 votes and 48 comments.
  posts[12].details += '\n\n' + Array.from({ length: 420 }, (_, line) => `2024-05-${String(1 + line % 28).padStart(2, '0')} 06:0${line % 10} sync worker: slot ${line} did not answer`).join('\n')
  // Merged duplicates. Canny moves votes and comments to the post that stays and keeps only a summary of the other.
  const open = posts.filter(row => row.status !== 'closed' && row.author)
  for (const [index, keep] of r.sample(open, 14).entries()) {
    const topic = r.pick(topics), post = { created: iso(Date.parse(keep.created) + day), details: index % 5 ? r.pick(reasons) : '', id: cannyId('post', 'merged-' + index), imageURLs: [], title: `${keep.title} please (${topic})` }
    keep.mergeHistory.push({ created: iso(Date.parse(keep.created) + 9 * day), post })
    truth.merged.push({ id: post.id, title: post.title, into: keep.id })
  }
  // A picture without words.
  for (const row of r.sample(posts, 6)) comment(row, r.pick(customers), '', { imageURLs: [`https://canny.io/images/${cannyId('image', row.id + 'c')}.jpg`] })
  // A customer pasted a link that signs them in.
  comment(posts[30], r.pick(customers), 'It fails here: https://app.fernlight.example/login?token=made-up-sign-in-link')
  // The cursor moved while the votes were read, so eleven votes came back twice.
  for (const again of r.sample(votes, 11)) votes.push({ ...again })
  // The vote list and the total do not agree everywhere: people voted or left while the pages were read.
  for (const [index, row] of r.sample(posts.slice(40), 7).entries()) { const by = index < 4 ? 1 + index % 2 : -1; row.score += by; truth.scoreGaps.push({ id: row.id, title: row.title, canny: row.score, listed: row.score - by }) }
  // Three people voted for one post from two vote records left behind by an old merge.
  for (const one of r.sample(votes.slice(100, 900), 3)) { votes.push({ ...one, id: cannyId('vote', 'second-' + one.id) }); truth.scoreGaps.push({ id: one.post.id, title: one.post.title, canny: one.post.score, listed: one.post.score, twice: true }) }
  for (const board of boards) if (posts.filter(row => row.board.id === board.id).length !== board.postCount) throw Error('The story lost a post on ' + board.name)
}
