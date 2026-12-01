import { readFileSync, readdirSync } from 'node:fs'
import ts from 'typescript'
import { verificationPlan } from './verify-app.mjs'

const root = new URL('../', import.meta.url)
const json = path => JSON.parse(readFileSync(new URL(path, root), 'utf8'))
const testExports = new Set(['it', 'test'])
const modifiers = new Set(['each', 'for', 'concurrent', 'sequential', 'fails', 'only', 'skip', 'skipIf', 'runIf', 'todo'])

function registrations(path) {
  const source = ts.createSourceFile(path, readFileSync(new URL(path, root), 'utf8'), ts.ScriptTarget.Latest, true)
  const names = new Set()
  const namespaces = new Set()
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    const framework = statement.moduleSpecifier.text
    if (framework !== 'node:test' && framework !== 'vitest') continue
    const imported = statement.importClause
    if (framework === 'node:test' && imported?.name) names.add(imported.name.text)
    const bindings = imported?.namedBindings
    if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text)
    if (bindings && ts.isNamedImports(bindings)) {
      for (const binding of bindings.elements) {
        if (testExports.has((binding.propertyName ?? binding.name).text)) names.add(binding.name.text)
      }
    }
  }
  function registration(expression) {
    if (ts.isIdentifier(expression)) return names.has(expression.text)
    if (ts.isPropertyAccessExpression(expression)) {
      const target = expression.expression
      const name = expression.name.text
      return modifiers.has(name) && registration(target)
        || testExports.has(name) && ts.isIdentifier(target) && namespaces.has(target.text)
    }
    return false
  }
  let count = 0
  function visit(node) {
    // A parameter table contributes a registration, while hooks and assertions do not.
    if (ts.isCallExpression(node) && registration(node.expression)) count++
    if (ts.isTaggedTemplateExpression(node) && registration(node.tag)) count++
    ts.forEachChild(node, visit)
  }
  visit(source)
  return count
}

const files = readdirSync(new URL('tests/', root), { recursive: true }).filter(path => /\.[cm]?[jt]sx?$/.test(path))
const framework = files.reduce((total, path) => total + registrations('tests/' + path), 0)
const scripts = json('package.json').scripts
const plan = await verificationPlan()
const commands = [...plan.push, ...plan.nightly].flatMap(shard => shard.commands)
const journeys = new Set()
for (const entry of [...commands, ...Object.values(scripts)]) {
  const command = entry.replace(/\bpnpm run ([\w:-]+)/, (match, alias) => scripts[alias] ?? match)
  const journey = /\bnode (tests\/(?:browser|runtime)\/[^ ]+\.mjs(?: .*)?)$/.exec(command)
  if (!journey) continue
  // Screenshot destinations and browser executable paths do not change the journey.
  const mode = [...command.slice(0, journey.index).matchAll(/\b([A-Z_][A-Z_0-9]*)=\S+/g)]
    .filter(([, name]) => name !== 'PENNY_EVIDENCE' && name !== 'PENNY_BROWSER_EXECUTABLE')
    .map(([setting]) => setting)
    .sort()
  journeys.add([...mode, journey[1]].join(' '))
}

const { cap } = json('test-budget.json')
const count = framework + journeys.size
console.log(`${count} counted tests (${framework} framework registrations, ${journeys.size} standalone journeys), cap ${cap}`)
if (!Number.isSafeInteger(cap) || cap < 1 || count > cap) process.exitCode = 1
