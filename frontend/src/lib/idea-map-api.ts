import type { IdeaMapRecord } from '../../../src/shared/idea-map'

async function request(url: string, body?: object): Promise<IdeaMapRecord> {
  const response = await fetch(url, { method: body ? 'POST' : 'GET', credentials: 'include', signal: AbortSignal.timeout(15_000),
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.detail || 'The idea map request failed.')
  return result
}
const base = (projectId: string, sourceId: string) => `/api/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(sourceId)}/ideas`

export const ideaMapApi = {
  get: (projectId: string, sourceId: string) => request(base(projectId, sourceId)),
  /** `next` looks for later papers again and keeps the ideas already found. */
  start: (projectId: string, sourceId: string, part: 'all' | 'next', agent?: string) => request(base(projectId, sourceId), { part, ...(agent ? { agent } : {}) }),
  cancel: (projectId: string, sourceId: string) => request(`${base(projectId, sourceId)}/cancel`, {}),
}
