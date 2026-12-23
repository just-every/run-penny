import { z } from 'zod'
import type { JsonSchemaObject, ToolDefinition } from '../../../../base/modules/agent-door/index.ts'
import { STOP_CALLS, STOP_SCOPES } from '../notifications/company-stops'
import { listStops, takeStops } from '../notifications/stops'
import { nativeTool } from './definition'

const clauses = ['NOTIFY-015']
const { read, take } = STOP_CALLS
const since = z.string().max(200).optional()

/** The two calls every tool of the company has, with their shared schemas. The door checks the shape of each row; an
 * address or a day nobody can read is answered by its position. */
export const stopTools: ToolDefinition[] = [
  { ...nativeTool({
    name: 'penny.stops.read', title: read.title, description: read.description, scope: STOP_SCOPES.read, readOnly: true, clauses,
    input: z.object({ since }), output: read.output,
    run: (input, { db }) => listStops(db, input.since),
  }), inputSchema: read.input as JsonSchemaObject },
  { ...nativeTool({
    name: 'penny.stops.take', title: take.title, description: take.description, scope: STOP_SCOPES.take, clauses,
    input: z.object({ stops: z.array(z.unknown()), since }), output: take.output,
    run: async ({ stops, since }, { db, actor }) => {
      const { given, answer } = await takeStops(db, actor, stops)
      return since === undefined ? answer : { ...answer, ...await listStops(db, since, given) }
    },
  }), inputSchema: take.input as JsonSchemaObject },
]
