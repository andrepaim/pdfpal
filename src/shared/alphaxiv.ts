import { z } from 'zod'

const id = z.string().min(1).max(256)
const session = { generation: z.uuid() }
const project = { ...session, projectId: id }
const refresh = z.boolean().default(false)
const action = z.strictObject(session)
export const alphaInput = {
  connect: action,
  disconnect: action,
  'cancel-connect': action,
  preferences: z.strictObject({ ...session, resolvePublicMetadata: z.boolean() }),
  feed: z.strictObject({ ...project, limit: z.int().min(1).max(50).default(20), refresh }),
  folders: z.strictObject({ ...session, refresh }),
  saved: z.strictObject({
    ...project,
    folderIds: z.array(id).min(1).max(500),
    includeChildren: z.boolean().default(false),
    refresh,
  }),
  similar: z.strictObject({
    ...project,
    sourceId: id,
    question: z.string().trim().min(4).max(600),
    keywords: z.array(z.string().trim().min(1).max(100)).min(1).max(10),
    priority: z.enum(['recency', 'historical']).optional(),
  }),
  resolve: z.strictObject({ ...project, candidateIds: z.array(z.uuid()).min(1).max(50) }),
  import: z.strictObject({
    ...project,
    candidateId: z.uuid(),
    revision: z.int().positive(),
    operationId: z.uuid(),
    collectionId: id.nullable().optional(),
    keepBoth: z.boolean().default(false),
  }),
  'import-status': z.strictObject({ ...project, operationId: z.uuid() }),
}
export type AlphaRequest<K extends keyof typeof alphaInput> = z.output<(typeof alphaInput)[K]>
export interface Capabilities {
  feed: boolean
  saved: boolean
  similar: boolean
}
export interface AlphaStatus {
  generation: string
  state: 'connecting' | 'connected' | 'disconnected' | 'reconnect' | 'locked'
  tools: Capabilities
  persistent: boolean
  resolvePublicMetadata: boolean
  notice?: string
}
export interface Folder {
  id: string
  name: string
  parent: string | null
  sharing: string
  count: number
  returned: number
  truncated: boolean
}
export interface Paper {
  workId: string | null
  revision: number | null
  title: string
  authors: string[]
  date: string
  preview: string
  rank: number
  folders: string[]
  link: string | null
}
export interface Candidate extends Paper {
  id: string
  matches: { id: string; revision: number | null }[]
  state: 'ready' | 'needs_lookup' | 'existing' | 'review_version' | 'link_only' | 'unavailable'
}
export interface Snapshot {
  cards: Candidate[]
  folders: Folder[]
  omitted: number
  fetched: number
  warning?: string
}
export interface Receipt {
  status: 'added' | 'existing' | 'running' | 'unknown' | 'failed'
  sourceId?: string
  pages?: number
  searchable?: boolean
}
