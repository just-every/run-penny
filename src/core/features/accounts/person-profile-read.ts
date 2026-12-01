import type { PersonProfile, ProfileRequest } from './person-profile'

export async function readPersonProfile(db: D1Database, id: string): Promise<PersonProfile | null> {
  const person = await db.prepare('SELECT id, display_name AS displayName FROM requesters WHERE id = ?')
    .bind(id).first<Omit<PersonProfile, 'posts'>>()
  if (!person) return null
  const posts = await db.prepare(`
    SELECT id, slug, title FROM requests WHERE author_requester_id = ?
    ORDER BY created_at DESC, id
  `).bind(id).all<ProfileRequest>()
  return { ...person, posts: posts.results }
}
