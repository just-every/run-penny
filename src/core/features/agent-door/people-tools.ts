import { z } from 'zod'
import type { PennyRuntime } from '../../app/runtime'
import { joinRequesters } from '../requests/identity-join'
import { planJoin } from '../requests/identity-join-plan'
import { id, nativeTool, objectResult } from './definition'

const pair = { customerId: id, otherCustomerId: id }
const clauses = ['REQ-024']

/** Joining two people is the owner's decision. A policy that lets the agent act alone, or another person's approval, is
 * not the owner's yes: the call then changes nothing and names the page where the owner gives it. */
export const peopleTools = (runtime: PennyRuntime) => [
  nativeTool({
    name: 'penny.people.join_preview', title: 'Read what joining two people would move',
    description: 'Two records of one person, such as an imported voter who later signed in, are counted twice until the owner joins them. Read who would stay, what would move, whether one of them said stop and that it cannot be undone. The person who signs in stays, whichever ID you give first. An equal name or address is a hint, never proof: say to the owner why you think it is one person. IDs are the customerId of penny.requests.askers.',
    scope: 'workspace:read', readOnly: true, clauses, input: z.object(pair), output: objectResult,
    target: async ({ customerId }) => ({ kind: 'requester', id: customerId }),
    run: ({ customerId, otherCustomerId }, { db }) => planJoin(db, customerId, otherCustomerId),
  }),
  nativeTool({
    name: 'penny.people.join', title: 'Join two records of one person',
    description: 'Joins the two people of penny.people.join_preview, with its planHash, after the owner’s yes. joined says whether it happened. When it is false nothing changed: give the owner the ownerPage link, where they read what moves and say yes. Never ask for the join without telling the owner that it cannot be undone.',
    scope: 'people:write', clauses, classes: ['external'], input: z.object({ ...pair, planHash: z.string().length(64) }), output: { type: 'object', properties: { joined: { type: 'boolean' } }, required: ['joined'] },
    classify: async () => [{ class: 'external', facts: { measure: 1, counterparty: 'public' } }],
    target: async ({ customerId }) => ({ kind: 'requester', id: customerId }),
    summary: async ({ customerId, otherCustomerId }, { db }) => {
      const { stays, words } = await planJoin(db, customerId, otherCustomerId)
      return { target: { id: stays.id, name: stays.name }, items: words }
    },
    run: async ({ customerId, otherCustomerId, planHash }, { db, actor }, { approvers }) => {
      const owner = await db.prepare("SELECT 1 AS found FROM oa_operators WHERE role='owner' AND status='active' AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(approvers.map(person => person.id))).first('found')
      if (!owner) return { joined: false, reason: 'The owner has not said yes.', ownerPage: `${runtime.configuration.appOrigin}/app/customers?${new URLSearchParams({ directory: 'requesters', item: customerId, join: otherCustomerId })}` }
      const { stays, leaves, moves } = await joinRequesters(db, customerId, otherCustomerId, planHash, actor)
      return { joined: true, id: stays.id, stays, leaves, moves }
    },
  }),
]
