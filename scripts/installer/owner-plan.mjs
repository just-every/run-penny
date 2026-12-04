import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main as owner } from '@runeditrun/rer/modules/deploy-kit/owner-cli'

// Let rer package the real build, validate migrations and return its names-only
// plan from this installation's declaration. Leave no persistent dry-run state.
export async function localPlan(context, target) {
  const directory = await mkdtemp(join(tmpdir(), 'penny-owner-plan-'))
  try {
    const path = join(directory, 'declaration.json')
    await writeFile(path, JSON.stringify(target.declaration), { mode: 0o600 })
    const { plan } = await owner(['local-plan', '--declaration', path, '--environment', target.environment],
      target.effective, { cwd: context.root, localOnlyKeys: context.localOnlyKeys, signal: context.signal })
    return plan
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
