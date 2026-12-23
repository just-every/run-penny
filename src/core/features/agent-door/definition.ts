import { z } from 'zod'
import { ToolRefusal, type ToolContext, type ToolDefinition, type ClassAndFacts, type ClassId } from '../../../../base/modules/agent-door/index.ts'
import { refused } from '../../../../base/modules/agent-door/answers.ts'
import { MutationError } from '../../app/operator-mutations'
import { RequestLifecycleError } from '../requests/lifecycle-types'
import { ListQueryError } from '../workspace/list-query'
import { NativeError } from '../auth/native-tokens'
import { inputSchema } from './schema'
import { nativeAudit, nativeContext } from './context'

export const text = z.string().trim().min(1).max(20000)
export const id = z.string().min(1).max(160)
export const idResult = { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }
export const okResult = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] }
export const objectResult = { type: 'object' }
export const arrayResult = { type: 'object', properties: { items: { type: 'array', items: { type: 'object' } } }, required: ['items'] }
export const standard = () => [{ class: 'standard' as const, facts: { measure: 1 } }]

const explained = (code: string, { message }: Error) => new ToolRefusal(code, message, { reason: message })

type Native = Awaited<ReturnType<typeof nativeContext>>
interface Definition<T extends z.ZodObject> {
  name: string; title: string; description: string; scope: string; clauses: string[]; input: T
  classes?: ClassId[]
  /** The call brings in older records, so it is refused while the owner has imports turned off. */
  imports?: ToolDefinition['imports']
  additionalScopes?: string[]
  classify?(input: z.output<T>, native: Native): Promise<ClassAndFacts[]>
  output: ToolDefinition['outputSchema']; readOnly?: boolean
  resources?(input: z.output<T>, result: unknown): Array<{ uri: string; name: string }>
  run(input: z.output<T>, native: Native, ctx: ToolContext): Promise<unknown>
  target?(input: z.output<T>, native: Native): Promise<{ kind: string; id: string } | null>
  revision?(input: z.output<T>, native: Native): Promise<string | number | null>
  summary?(input: z.output<T>, native: Native, ctx: ToolContext): Promise<{ target?: { id?: string; name?: string }; items?: string[] }>
}
export function nativeTool<T extends z.ZodObject>(definition: Definition<T>): ToolDefinition {
  const parse = (args: Record<string, unknown>) => {
    const { idempotency_key: _key, expected_revision: _revision, ...input } = args
    return definition.input.strip().parse(input) as z.output<T>
  }
  const protect = async <R>(action: () => Promise<R>) => {
    try { return await action() } catch (error) {
      if (error instanceof ToolRefusal) throw error
      // What the caller can correct keeps the operator app's own words. A missing or inaccessible record says nothing more.
      if (error instanceof MutationError) throw error.status === 404 ? refused('resource_unavailable') : explained(error.status === 409 ? 'revision_conflict' : 'invalid_arguments', error)
      if (error instanceof RequestLifecycleError) throw error.status === 404 ? refused('resource_unavailable') : explained(error.code, error)
      if (error instanceof ListQueryError) throw explained('invalid_arguments', error)
      if (error instanceof NativeError) throw error.status === 404 ? refused('resource_unavailable') : new ToolRefusal(error.code, error.hint ?? `Penny refused this call: ${error.code.replaceAll('_', ' ')}.`)
      if (error instanceof z.ZodError) throw refused('invalid_arguments')
      throw error
    }
  }
  const requireScopes = (ctx: ToolContext) => {
    if (definition.additionalScopes?.some(scope => !ctx.scopes.includes(scope))) throw refused('insufficient_scope')
  }
  const tool: ToolDefinition = {
    name: definition.name, title: definition.title, description: definition.description, scope: definition.scope,
    readOnly: definition.readOnly ?? false, clauses: definition.clauses, classes: definition.classes ?? ['standard'], untrusted: true,
    inputSchema: inputSchema(definition.input), outputSchema: definition.output,
    classify: (args, ctx, completed) => protect(async () => {
      // A completed write can return the original receipt without running again.
      requireScopes(ctx)
      const native = await nativeContext(ctx)
      return completed ? [...completed] : definition.classify ? definition.classify(parse(args), native) : standard()
    }),
    summary: (args, ctx) => protect(async () => definition.summary ? definition.summary(parse(args), await nativeContext(ctx), ctx) : { items: [definition.title] }),
    run: (args, ctx) => protect(async () => {
      requireScopes(ctx)
      const input = parse(args), native = await nativeContext(ctx, !definition.readOnly)
      const result = await definition.run(input, native, ctx)
      if (!definition.readOnly) await nativeAudit(ctx, definition.name, result && typeof result === 'object' && 'id' in result ? String(result.id) : null)
      return { result, ...(definition.resources ? { resources: definition.resources(input, result) } : {}) }
    }),
  }
  if (definition.imports) tool.imports = definition.imports
  if (definition.target) tool.target = (args, ctx) => protect(async () => definition.target!(parse(args), await nativeContext(ctx)))
  if (definition.revision) {
    tool.revisionType = 'string'
    tool.revision = (args, ctx) => protect(async () => definition.revision!(parse(args), await nativeContext(ctx)))
  }
  return tool
}
