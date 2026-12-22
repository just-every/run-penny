import { randomUUID } from 'node:crypto';
let question;
/** Native HTTP writes create fresh phase-local records and original scoped keys. */
export default async function ({ phase, request, origin, cookie, email, mail }) {
 const native = async (path, body, method = 'POST') => {
  const response = await request(origin + path, { method, headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!response.ok) throw Error('Native fixture lifecycle failed');
  return response.json();
 };
 const actor = (await native('/api/auth/session', undefined, 'GET')).operator;
 const slug = () => 'agent-' + randomUUID().replaceAll('-', '');
 const board = slug(), publicBoard = slug();
 await native('/api/operator/boards', { slug: board, name: 'Agent triage ' + phase, visibility: 'internal' });
 await native('/api/operator/boards', { slug: publicBoard, name: 'Customer feedback ' + phase, visibility: 'public' });
 const published = await native('/api/operator/requests', { title: 'Customer feedback fixture', description: 'Public customer-safe wording.', boardSlug: publicBoard, evidenceIds: [] });
 await native('/api/operator/requests/' + published.slug + '/moderate', { verdict: 'approved' });
 const duplicate = await native('/api/operator/requests', { title: 'The same feedback again', description: 'Public customer-safe wording.', boardSlug: publicBoard, evidenceIds: [] });
 await native('/api/operator/requests/' + duplicate.slug + '/moderate', { verdict: 'approved' });
 const held = await native('/api/operator/requests', { title: 'A held post', description: 'Not feedback.', boardSlug: publicBoard, evidenceIds: [] });
 const internal = async title => native('/api/operator/requests', { title, description: 'Private wording.', boardSlug: board, evidenceIds: [] });
 const kept = await internal('Internal idea'), internalDuplicate = await internal('The same internal idea');
 const captureSnooze = () => native('/api/operator/evidence', { sourceType: 'free_text', sourceLabel: 'Synthetic triage ' + phase, wording: 'Evidence waiting for follow-up.', observedAt: new Date().toISOString() });
 const snooze = { id: (await captureSnooze()).id, httpId: (await captureSnooze()).id, until: new Date(Date.now() + 7 * 86400000).toISOString() };
 // A customer with a verified address and permission for this request can be asked a question. One post serves
 // every phase, within the limits on sign-in mail and customer posts.
 if (mail && !question) {
  const visit = async (path, body, token) => {
   const response = await request(origin + path, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), headers: { Origin: origin, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) } });
   if (!response.ok) throw Error('Visitor fixture lifecycle failed');
   return response.json();
  };
  const after = Date.now();
  await visit('/api/public/identity/email', { email, displayName: 'Synthetic customer' });
  const link = new URL(mail.read({ after }).at(-1).text.match(/https?:\/\/\S+/)[0]);
  const { token } = await visit('/api/public/identity/email/verify', { token: new URLSearchParams(link.hash.slice(1)).get('token') });
  const { subscriptionDisclosure } = (await visit('/api/public/boards')).find(item => item.slug === publicBoard);
  question = await visit('/api/public/requests', { title: 'Export the list', description: 'We need an export.', boardSlug: publicBoard, emailUpdates: true, subscriptionVersion: subscriptionDisclosure.version, idempotencyKey: randomUUID() }, token);
 }
 const issued = await native('/api/operator/integrations/keys', { name: 'Synthetic scoped capture', scopes: ['requests:write'] });
 return { values: { snooze, board: { slug: board }, actor: { id: actor.id }, tag: { name: 'Triage ' + randomUUID() }, internalBoard: { slug: slug() }, publicBoard: { slug: slug() }, published, duplicate, held, kept, internalDuplicate, ...(question ? { question: { slug: question.slug } } : {}) },
  clients: { local: { token: issued.token, clientId: 'penny-api/' + issued.credential.id, agent: { id: 'penny-key-' + issued.credential.id, name: issued.credential.name, specialist: 'feedback-triager' } } } };
}
