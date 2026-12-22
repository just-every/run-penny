import { cannyId, day, iso, now } from './random.mjs'
import { company, first, gyms, last, promises, team } from './story.mjs'

const slug = text => text.normalize('NFKD').replace(/[^\w ]/g, '').trim().toLowerCase().replace(/\s+/g, '-')
const site = gym => (slug(gym) || 'gym') + '.example'
export function people(r) {
  const companies = gyms.map((name, index) => ({ created: iso(now - (2600 - index * 60) * day), customFields: { plan: r.pick(['club', 'studio', 'group']) }, domain: site(name), id: 'gym-' + (index + 1), memberCount: 0, monthlySpend: r.int(4, 90) * 10, name }))
  const users = []
  const add = (key, name, gym, extra = {}) => {
    const created = extra.created ?? iso(now - r.int(20, 2800) * day - r.int(0, day)), firm = companies.find(item => item.name === gym)
    if (firm) firm.memberCount++
    const user = { id: cannyId('user', key), alias: r.pick(['Green', 'Quick', 'Calm', 'Bright']) + ' ' + r.pick(['Fish', 'Heron', 'Gecko', 'Ibex']), avatarURL: r.chance(.3) ? `https://canny.io/images/${cannyId('avatar', key)}.jpg` : null,
      companies: firm ? [{ created: firm.created, customFields: firm.customFields, id: firm.id, monthlySpend: firm.monthlySpend, name: firm.name }] : [], created, customFields: r.chance(.2) ? { language: r.pick(['en', 'de', 'fr']) } : null,
      email: firm ? `member${users.length}@${site(gym)}` : null, isAdmin: false, lastActivity: r.chance(.8) ? iso(Math.max(Date.parse(created), now - r.int(0, 900) * day)) : null, name,
      url: `${company.canny}/admin/users/${slug(name) || 'user'}-${users.length}`, userID: r.chance(.75) ? 'fl_' + (10000 + users.length) : null, ...extra }
    users.push(user)
    return user
  }
  for (const [index, person] of team.entries()) add('team-' + person.key, person.name, null, { isAdmin: true, email: person.key + '@fernlight.example', created: iso(Date.parse('2019-03-04T10:00:00Z') + index * 200 * day), userID: null })
  for (const promise of promises) add('promised-' + promise.gym + promise.customer, promise.customer, promise.gym, { created: '2021-05-06T07:08:09.000Z' })
  while (users.length < 880) add('person-' + users.length, `${r.pick(first)} ${r.pick(last)}`, r.pick(gyms))
  // One person with two accounts, written with a capital letter the second time. Canny kept both.
  for (const one of users.slice(40, 52)) add('again-' + one.id, one.name, one.companies[0].name, { email: one.email[0].toUpperCase() + one.email.slice(1), userID: null })
  // Votes that support entered for a person without an address.
  for (let index = 0; index < 8; index++) add('no-address-' + index, `${r.pick(first)} (${r.pick(gyms)})`, null, { userID: null, lastActivity: null })
  return { users, companies }
}
/** Canny embeds a short user inside posts, votes and comments. */
export const shortUser = user => user && ({ id: user.id, created: user.created, email: user.email, isAdmin: user.isAdmin, name: user.name, url: user.url, userID: user.userID })
