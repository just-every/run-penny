import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

const brandingFile = fileURLToPath(new URL('../src/branding.json', import.meta.url))
const moduleName = 'penny:public-branding'
const moduleId = '\0' + moduleName

/** rer records shared company contact details beside the public theme. Only
 * project the fields that belong in a browser module, even in Vite dev. */
export function publicBranding(): Plugin {
  return {
    name: 'penny-public-branding',
    config: () => ({ resolve: { alias: [{ find: /^@\/branding\.json$/, replacement: moduleName }] } }),
    resolveId(id) { if (id === moduleName) return moduleId },
    load(id) {
      if (id !== moduleId) return
      this.addWatchFile(brandingFile)
      const { name, description, accent, logo } = JSON.parse(readFileSync(brandingFile, 'utf8'))
      return `export default ${JSON.stringify({ name, description, accent, logo })}`
    },
  }
}

const firstRunFile = fileURLToPath(new URL('../src/first-run.json', import.meta.url))
const firstRunModule = 'penny:company-first-run'
const firstRunId = '\0' + firstRunModule

/** Load the private manifest inside the Worker after denying its raw Vite URL. */
export function companyFirstRunSource(): Plugin {
  return {
    name: 'penny-company-first-run',
    config: () => ({ resolve: { alias: [{ find: /^@\/first-run\.json$/, replacement: firstRunModule }] } }),
    resolveId(id) { if (id === firstRunModule) return firstRunId },
    load(id) {
      if (id !== firstRunId) return
      if (this.environment.name !== 'ssr') this.error('Company first-run configuration is Worker-only.')
      this.addWatchFile(firstRunFile)
      return `export default ${JSON.stringify(JSON.parse(readFileSync(firstRunFile, 'utf8')))}`
    },
  }
}
