import type { GhRepo } from '../collect/repos/types.js'

export const repo = (id: number, fullName: string, visibility: GhRepo['visibility'] = 'private'): GhRepo =>
  ({ id, fullName, visibility, fork: false, archived: false, sizeKb: 1, pushedAt: null, admin: true })
