import type { DictionaryDefineResponse } from '../../../src/shared/dictionary'
import { beginOperation } from './telemetry'
// Centralized API client for pdfpal v2

const BASE = '/api'

async function apiFetch<T>(path: string, opts?: RequestInit): Promise<T> {
  // Only set a JSON content-type when there's actually a body — Fastify's
  // JSON body parser rejects bodyless requests (e.g. DELETE) that declare
  // one, which used to 500 on every source/project/note removal.
  const finish=path.includes('/search')?beginOperation('search'):path.split('?')[0]!.endsWith('/sources/upload')?beginOperation('pdf_import'):undefined
  let res:Response
  try{res = await fetch(BASE + path, {
    credentials: 'include',
    ...opts,
    headers: { ...(opts?.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...opts?.headers },
  })
  }catch(error){finish?.('failed');throw error}
  finish?.(res.ok?'completed':'failed')
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }))
    throw Object.assign(new Error(err.detail || `API error ${res.status}`), { code: err.code })
  }
  // Deleting a highlight answers 204 with no body.
  if (res.status === 204) return undefined as T
  return res.json()
}

// ── Projects ─────────────────────────────────────────────────────────────────

export interface Project {
  id: string
  title: string
  description: string
  created_at: string
  accessed_at: string
  source_count: number
  note_count: number
  chat_count: number
}

export interface Source {
  id: string
  project_id: string
  type: 'pdf' | 'url' | 'text' | 'kindle'
  author?: string | null
  kindle_book_key?: string | null
  url?: string
  title?: string
  pages: number
  last_page_read: number
  pdf_text?: string
  excerpt?: string
  collection_id?: string | null
  created_at: string
  accessed_at: string
}

export interface Collection {
  id: string
  project_id: string
  parent_id: string | null
  name: string
  position: number
  created_at: string
  source_count: number
}

export interface Note {
  id: string
  project_id: string
  source_id?: string
  title: string
  content?: string
  preview?: string
  created_at: string
  updated_at: string
}

export const projectsApi = {
  list: () => apiFetch<Project[]>('/projects'),
  create: (title: string, description?: string) =>
    apiFetch<Project>('/projects', { method: 'POST', body: JSON.stringify({ title, description }) }),
  get: (id: string) => apiFetch<Project>(`/projects/${id}`),
  update: (id: string, data: Partial<{ title: string; description: string }>) =>
    apiFetch(`/projects/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  delete: (id: string) => apiFetch(`/projects/${id}`, { method: 'DELETE' }),
}

export const sourcesApi = {
  addKindle: (projectId: string, book: { url: string; title: string; author?: string }) =>
    apiFetch<Source>(`/projects/${projectId}/kindle-books`, { method: 'POST', body: JSON.stringify(book) }),
  list: (projectId: string) => apiFetch<Source[]>(`/projects/${projectId}/sources`),
  get: (projectId: string, sourceId: string) =>
    apiFetch<Source>(`/projects/${projectId}/sources/${sourceId}`),
  delete: (projectId: string, sourceId: string) =>
    apiFetch(`/projects/${projectId}/sources/${sourceId}`, { method: 'DELETE' }),
  updateTitle: (projectId: string, sourceId: string, title: string) =>
    apiFetch(`/projects/${projectId}/sources/${sourceId}`, { method: 'PATCH', body: JSON.stringify({ title }) }),
  setCollection: (projectId: string, sourceId: string, collectionId: string | null) =>
    apiFetch(`/projects/${projectId}/sources/${sourceId}`, { method: 'PATCH', body: JSON.stringify({ collection_id: collectionId }) }),
  updateLastPageRead: (projectId: string, sourceId: string, lastPageRead: number) =>
    apiFetch(`/projects/${projectId}/sources/${sourceId}`, {
      method: 'PATCH', body: JSON.stringify({ last_page_read: lastPageRead }), keepalive: true,
    }),
  upload: (projectId: string, file: File, collectionId?: string | null) => {
    const body = new FormData()
    body.append('file', file)
    const query = collectionId ? `?collection_id=${encodeURIComponent(collectionId)}` : ''
    return apiFetch<Source>(`/projects/${projectId}/sources/upload${query}`, { method: 'POST', body })
  },
  addUrl: async (projectId: string, url: string, collectionId?: string | null) => {
    const res = await fetch(`${BASE}/extract`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, project_id: projectId, collection_id: collectionId ?? undefined }),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }))
      throw new Error(err.detail || `Failed to add source`)
    }
    return res.json() as Promise<Source>
  },
}

export const collectionsApi = {
  list: (projectId: string) => apiFetch<Collection[]>(`/projects/${projectId}/collections`),
  create: (projectId: string, name: string, parentId?: string | null) =>
    apiFetch<Collection>(`/projects/${projectId}/collections`, { method: 'POST', body: JSON.stringify({ name, parent_id: parentId ?? undefined }) }),
  rename: (projectId: string, id: string, name: string) =>
    apiFetch(`/projects/${projectId}/collections/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  move: (projectId: string, id: string, parentId: string | null) =>
    apiFetch(`/projects/${projectId}/collections/${id}`, { method: 'PATCH', body: JSON.stringify({ parent_id: parentId }) }),
  delete: (projectId: string, id: string) =>
    apiFetch(`/projects/${projectId}/collections/${id}`, { method: 'DELETE' }),
}

export const notesApi = {
  list: (projectId: string) => apiFetch<Note[]>(`/projects/${projectId}/notes`),
  listBySource: (projectId: string, sourceId: string) =>
    apiFetch<Note[]>(`/projects/${projectId}/sources/${sourceId}/notes`),
  create: (projectId: string, data: { title?: string; content?: string; source_id?: string }) =>
    apiFetch<{ id: string }>(`/projects/${projectId}/notes`, { method: 'POST', body: JSON.stringify(data) }),
  get: (projectId: string, noteId: string) =>
    apiFetch<Note>(`/projects/${projectId}/notes/${noteId}`),
  update: (projectId: string, noteId: string, data: { title?: string; content?: string; expected_updated_at?: string }) =>
    apiFetch<{ok:boolean;updated_at:string}>(`/projects/${projectId}/notes/${noteId}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (projectId: string, noteId: string) =>
    apiFetch(`/projects/${projectId}/notes/${noteId}`, { method: 'DELETE' }),
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  sources_used?: string[]
  created_at?: string
  visual_id?: string | null
}

export interface ChatSession {
  id: string
  source_id: string | null
  title: string
  source_title?: string
  message_count: number
  first_message?: string
  created_at: string
  accessed_at: string
}

export interface RelatedPaper {
  id?: number
  s2_paper_id?: string
  title: string
  authors: string
  year?: number
  arxiv_url?: string
  pdf_url?: string
  relation: 'reference' | 'citation'
}

export interface RelatedResult {
  references: RelatedPaper[]
  citations: RelatedPaper[]
  cached: boolean
  paper_id?: string
  provider?: 'semantic_scholar' | 'openalex'
  error?: string
}

export interface SearchResult {
  s2_paper_id?: string
  title: string
  authors: string
  year?: number
  venue?: string
  citation_count?: number
  arxiv_url?: string
  pdf_url?: string
}

export interface SearchPassage {
  source_id: string
  source_title: string
  page_number: number
  content: string
  score: number
}

export interface Highlight {
  id: string
  source_id: string
  source_title: string
  collection_id: string | null
  collection_name: string | null
  page_number: number
  text: string
  color: string
  created_at: string
}

export const searchApi = {
  papers: (q: string) => apiFetch<{ results: SearchResult[]; error?: string }>(`/search/papers?q=${encodeURIComponent(q)}`),
  inProject: (projectId: string, q: string) => apiFetch<{ results: SearchPassage[] }>(`/projects/${projectId}/search?q=${encodeURIComponent(q)}`),
}

export const highlightsApi = {
  list: (projectId: string) => apiFetch<Highlight[]>(`/projects/${projectId}/highlights`),
}

export const relatedApi = {
  get: (projectId: string, sourceId: string, refresh = false) =>
    apiFetch<RelatedResult>(`/projects/${projectId}/sources/${sourceId}/related${refresh ? '?refresh=true' : ''}`),
}

export const dictionaryApi = {
  // The text around the selection goes only to the local server, which uses
  // it to recognise a compound such as "neural network" around one word and,
  // when contextual definitions are on, to order meanings with a local model.
  // The answer arrives once, already in its final order.
  define: (text: string, context: { before: string; after: string }, signal?: AbortSignal) =>
    apiFetch<DictionaryDefineResponse>(`/dictionary/define?${new URLSearchParams({ text, ...context })}`, { signal }),
}

/** The reader's "Order meanings by context" setting (English, local model). */
export interface ContextualStatus {
  enabled: boolean
  locked: boolean
  language: 'en'
  state: 'off' | 'unavailable' | 'needs_download' | 'downloading' | 'installing' | 'loading' | 'ready' | 'failed'
  error: string | null
  model_source: string | null
  runtime_source: string | null
  download: { required_bytes: number | null; received_bytes: number; total_bytes: number }
}

export const contextualApi = {
  status: () => apiFetch<ContextualStatus>('/dictionary/contextual'),
  setEnabled: (enabled: boolean) => apiFetch<ContextualStatus>('/dictionary/contextual', { method: 'POST', body: JSON.stringify({ enabled }) }),
  // The only request that makes pdfpal use the network for this setting, sent with the size the reader confirmed.
  download: (acceptBytes: number) => apiFetch<ContextualStatus>('/dictionary/contextual/download', { method: 'POST', body: JSON.stringify({ accept_bytes: acceptBytes }) }),
  cancel: () => apiFetch<ContextualStatus>('/dictionary/contextual/download/cancel', { method: 'POST', body: '{}' }),
}

export const chatApi = {
  getProjectChat: (projectId: string) =>
    apiFetch<{ messages: ChatMessage[] }>(`/projects/${projectId}/chat`),
  getSourceChat: (projectId: string, sourceId: string) =>
    apiFetch<{ messages: ChatMessage[] }>(`/projects/${projectId}/sources/${sourceId}/chat`),
  listSessions: (projectId: string) =>
    apiFetch<ChatSession[]>(`/projects/${projectId}/chats`),
  clearProjectChat: (projectId: string) =>
    apiFetch(`/projects/${projectId}/chat`, { method: 'DELETE' }),
  clearSourceChat: (projectId: string, sourceId: string) =>
    apiFetch(`/projects/${projectId}/sources/${sourceId}/chat`, { method: 'DELETE' }),
}

export interface Annotation {
  id: string
  source_id: string
  project_id: string
  page_number: number
  x1: number
  y1: number
  x2: number
  y2: number
  // Per-line boxes for highlights spanning multiple lines; x1..y2 above is
  // their union. Null for annotations created before this field existed, or
  // when the highlight is a single line — render those with the x1..y2 box.
  rects: { x1: number; y1: number; x2: number; y2: number }[] | null
  text: string
  color: string
  created_at: string
}

export const annotationsApi = {
  list: (projectId: string, sourceId: string) =>
    apiFetch<Annotation[]>(`/projects/${projectId}/sources/${sourceId}/annotations`),
  create: (projectId: string, sourceId: string, data: Omit<Annotation, 'id' | 'source_id' | 'project_id' | 'created_at'>) =>
    apiFetch<Annotation>(`/projects/${projectId}/sources/${sourceId}/annotations`, {
      method: 'POST', body: JSON.stringify(data),
    }),
  delete: (projectId: string, sourceId: string, annotationId: string) =>
    apiFetch(`/projects/${projectId}/sources/${sourceId}/annotations/${annotationId}`, { method: 'DELETE' }),
  updateColor: (projectId: string, sourceId: string, annotationId: string, color: string) =>
    apiFetch<Annotation>(`/projects/${projectId}/sources/${sourceId}/annotations/${annotationId}`, {
      method: 'PATCH', body: JSON.stringify({ color }),
    }),
}

import type { AlphaRequest, AlphaStatus, Candidate, Receipt, Snapshot, alphaInput } from '../../../src/shared/alphaxiv'
type AlphaReply<K> = K extends 'resolve' ? {cards:Candidate[];missing:number}
  : K extends 'import'|'import-status' ? Receipt
  : K extends 'feed'|'saved'|'folders'|'similar' ? Snapshot
  : AlphaStatus
export const alphaApi = {
  status: () => apiFetch<AlphaStatus>('/alphaxiv/status'),
  post: <K extends keyof typeof alphaInput>(path: K, data:AlphaRequest<K>,signal?:AbortSignal) =>
    apiFetch<AlphaReply<K>>('/alphaxiv/'+path,{ method:'POST',body:JSON.stringify(data),signal }),
}
