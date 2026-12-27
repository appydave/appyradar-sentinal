// Lets plain Node run this repo's TypeScript, whose imports end in `.js`.
// Bun needs none of this.
import * as nodeModule from 'node:module'
import { delimiter } from 'node:path'

// under launchd PATH is bare; gh, git and ssh still have to be found
process.env.PATH = [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].join(delimiter)

nodeModule.registerHooks?.({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL?.includes('/src/')) {
      try { return next(specifier.slice(0, -3) + '.ts', context) } catch {}
    }
    return next(specifier, context)
  },
})

export const load = path => import(new URL('../src/' + path, import.meta.url).href)
