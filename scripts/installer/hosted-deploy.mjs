import { ownerDeploy as publicOwnerDeploy } from '@runeditrun/rer/deploy'
import { deployPenny } from './deploy.mjs'
import { buildSource } from './build-source.mjs'

// rer's isolated deploy loads this adapter inside its networkless build container, which sets the committed source's
// identity. There the hook must only prepare the product through rer's public ownerDeploy; the trusted controller
// uploads it and claims the owner. Every other run (setup, own-account and operator-trusted deploys) keeps Penny's own
// owner deploy, which saves the owner's settings and applies mail-domain grants.
export const isolatedBuild = () => process.env.RER_BUILD_SOURCE_SHA !== undefined

export const isolatedLifecycle = {
  async run(root, _input, store, _onApp, signal) {
    await buildSource((command, args) => store.run('Building your application', command, args, { cwd: root, signal, step: 'build' }))
  },
}

export function ownerDeploy(path, lifecycle = isolatedLifecycle) {
  return isolatedBuild() ? publicOwnerDeploy(path, lifecycle) : deployPenny
}
