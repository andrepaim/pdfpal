import { registerAlphaRoutes } from './alphaxiv.js'
import { registerCloudRoutes } from './cloud.js'
import { registerRecoveryRoutes } from './recovery.js'
import { registerCliRoutes, type CliRuntime } from './cli.js'
import { trashDelete } from '../core/trash.js'
import fs from 'node:fs'
import path from 'node:path'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import staticPlugin from '@fastify/static'
import open from 'open'
import { randomUUID } from 'node:crypto'
import { agentModelProvider, defaultAgentModel, type PdfpalConfig } from '../core/config.js'
import { openDatabase } from '../core/database.js'
import { ProjectService } from '../core/projects.js'
import { SourceService } from '../core/sources.js'
import { CollectionService } from '../core/collections.js'
import { NoteService } from '../core/notes.js'
import { RetrievalService } from '../core/retrieval.js'
import { listHighlights } from '../core/highlights.js'
import { ChatService, messageOrder } from '../core/chat.js'
import type { ProviderName as AgentName } from '../core/ai.js'
import { AgentService } from '../core/agents.js'
import { resolvePdf, excerptFromText } from '../core/pdf.js'
import { reasoningEffortSchema } from '../shared/reasoning-effort.js'
import { relatedPapers } from '../core/research.js'
import { registerDictionaryRoutes } from './dictionary.js'
import { ContextualService, type ContextualServiceOptions } from '../core/contextual-service.js'
import { PdfpalError } from '../core/types.js'
import { registerExtensionRoutes } from './extension.js'
import { registerExtensionManagement } from './extension-management.js'
import { ExtensionError } from '../core/extension-auth.js'
import { fileURLToPath } from 'node:url'
import { ZodError } from 'zod'
import { VisualExplanationService, VisualError } from '../core/visual-explanations.js'
import {errorReportsFor} from '../core/error-reports.js'
import { registerVisualRoutes } from './visual-explanations.js'
import { ShareCardService, ShareCardError } from '../core/share-cards.js'
import { registerShareCardRoutes } from './share-cards.js'
import { IdeaMapService, IdeaMapError } from '../core/idea-maps.js'
import { registerIdeaMapRoutes } from './idea-maps.js'

type Params = { projectId: string; sourceId: string; id: string }
const now = () => new Date().toISOString()

export async function buildServer(config: PdfpalConfig, cli?: CliRuntime, options: { contextual?: ContextualServiceOptions } = {}) {
  const app = Fastify({ logger: { serializers: { req: request => ({ method: request.method, url: request.url?.split('?')[0] }) } }, bodyLimit: 30 * 1024 * 1024 })
  const db = openDatabase(config)
  db.prepare("UPDATE ai_jobs SET status='interrupted',error='The app stopped before this answer completed.' WHERE status='running'").run()
  const projects = new ProjectService(db)
  const sources = new SourceService(db, config)
  const collections = new CollectionService(db)
  const notes = new NoteService(db, config)
  const chat = new ChatService(db, config)
  const visuals = new VisualExplanationService(db, config)
  const shareCards = new ShareCardService(db, config)
  const ideaMaps = new IdeaMapService(db, config)
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://www.googletagmanager.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' data: blob: https://*.google-analytics.com https://*.analytics.google.com https://firebaseinstallations.googleapis.com https://firebaselogging.googleapis.com https://firebaseperformance.googleapis.com https://firebaseremoteconfig.googleapis.com; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-src 'none'; frame-ancestors 'self'")
    // Browser documents may use the reader API only from its own origin.
    // The paired extension has a separate origin/token gate in its scoped routes.
    const host = request.headers.host ?? ''
    const local = ['127.0.0.1', 'localhost', '::1'].includes(config.host)
    if (local && !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) return reply.code(403).send({ code: 'FORBIDDEN', detail: 'Use the local pdfpal address.' })
    if (request.url.startsWith('/api/') && !request.url.startsWith('/api/extension/') && !['/api/cloud/auth/callback','/api/cloud/auth/browser'].includes(request.url.split('?')[0]!)) {
      if ((request.headers.origin && request.headers.origin !== `http://${host}`) || request.headers['sec-fetch-site'] === 'cross-site')
        return reply.code(403).send({ code: 'FORBIDDEN', detail: 'Open this action from pdfpal.' })
    }
  })
  await app.register(cors, { origin: false })
  await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024 } })

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ExtensionError) return reply.status(error.status).send({ detail: error.message, code: error.code })
    if (error instanceof VisualError) return reply.status(error.status).send({ detail: error.message })
    if (error instanceof IdeaMapError) return reply.status(error.status).send({ detail: error.message })
    if (error instanceof ShareCardError) return reply.status(error.status).send({ detail: error.message })
    if (error instanceof ZodError) return reply.status(400).send({ detail: error.issues.map(issue => issue.message).join('; ') })
    if (error instanceof app.multipartErrors.RequestFileTooLargeError) {
      return reply.status(413).send({ detail: 'PDF files must be 25 MB or smaller.', code: 'FILE_TOO_LARGE' })
    }
    const message = error instanceof Error ? error.message : String(error)
    const known = error instanceof PdfpalError ? error : new PdfpalError('INTERNAL_ERROR', message)
    const status = known.code === 'PDF_FETCH_TIMEOUT' ? 504 : known.exitCode === 3 ? 404 : known.exitCode === 2 || known.exitCode === 4 ? 400 : 500
    if(status>=500)errorReportsFor(db).record('SERVER_ERROR')
    reply.status(status).send({ detail: known.message, code: known.code, details: known.details, ...(_request.url.startsWith('/api/cli/') ? { exitCode: known.exitCode } : {}) })
  })

  app.get<{ Querystring: { project_id?: string; source_id?: string } }>('/api/ai-jobs', async request => db.prepare('SELECT id,question,status,answer,error,created_at FROM ai_jobs WHERE project_id=? AND source_id IS ? ORDER BY created_at DESC LIMIT 20').all(request.query.project_id || null,request.query.source_id || null))
  app.get('/api/health', async () => ({ status: 'ok' }))
  app.get('/api/auth/me', async () => ({ email: 'local@localhost', name: 'Local User', picture: '' }))
  app.post('/api/auth/logout', async () => ({ ok: true }))
  const closeCloud = await registerCloudRoutes(app, db, config)
  const backups = await registerRecoveryRoutes(app,db,config)
  let revision = 0
  registerAlphaRoutes(app, config, db, sources, () => { revision++ })
  const revisionInstance = cli?.identity.instance ?? randomUUID()
  app.get('/api/library/revision', async () => ({ instance: revisionInstance, revision }))
  if (cli) registerCliRoutes(app, db, config, cli, backups, () => { revision++ })
  app.get('/api/agents', async () => ({ default: config.aiMode === 'chatgpt' ? 'chatgpt' : config.agent, agents: [...(config.aiMode === 'chatgpt' ? [{ id: 'chatgpt', label: 'ChatGPT', available: true }] : []), ...await new AgentService(config).inspect()] }))
  const agentModels = new AgentService(config)
  app.get<{ Params: { agent: string } }>('/api/agent-models/:agent', async (request, reply) => {
    const agent = agentModelProvider.safeParse(request.params.agent)
    if (!agent.success) return reply.status(404).send({ detail: 'Model selection is unavailable for this assistant.' })
    reply.header('Cache-Control', 'no-store')
    return {
      models: await agentModels.models(agent.data),
      model: defaultAgentModel(config, agent.data),
      effortDefaults: config.agentEfforts[agent.data] ?? {},
    }
  })

  app.get('/api/projects', async () => projects.list())
  app.post<{ Body: { title: string; description?: string } }>('/api/projects', async request => projects.create(request.body.title, request.body.description))
  app.get<{ Params: Pick<Params, 'projectId'> }>('/api/projects/:projectId', async request => projects.resolve(request.params.projectId))
  app.patch<{ Params: Pick<Params, 'projectId'>; Body: { title?: string; description?: string } }>('/api/projects/:projectId', async request => {
    const project = projects.resolve(request.params.projectId)
    if (request.body.title !== undefined) projects.rename(project.id, request.body.title)
    if (request.body.description !== undefined) db.prepare('UPDATE projects SET description=?,accessed_at=? WHERE id=?').run(request.body.description, now(), project.id)
    return { ok: true }
  })
  app.delete<{ Params: Pick<Params, 'projectId'> }>('/api/projects/:projectId', async request => { projects.delete(request.params.projectId); return { ok: true } })

  app.get<{ Params: Pick<Params, 'projectId'> }>('/api/projects/:projectId/sources', async request => sources.list(request.params.projectId).map(({ pdf_text, ...source }) => ({ ...source, excerpt: excerptFromText(pdf_text) })))
  app.get<{ Params: Pick<Params, 'projectId' | 'sourceId'> }>('/api/projects/:projectId/sources/:sourceId', async request => sources.resolve(request.params.projectId, request.params.sourceId))
  app.patch<{ Params: Pick<Params, 'projectId' | 'sourceId'>; Body: { title?: string; collection_id?: string | null; last_page_read?: number } }>('/api/projects/:projectId/sources/:sourceId', async request => {
    if (request.body.title !== undefined) sources.rename(request.params.projectId, request.params.sourceId, request.body.title)
    if ('collection_id' in request.body) sources.setCollection(request.params.projectId, request.params.sourceId, request.body.collection_id ?? null)
    if (request.body.last_page_read !== undefined) sources.setLastPageRead(request.params.projectId, request.params.sourceId, request.body.last_page_read)
    return { ok: true }
  })
  app.delete<{ Params: Pick<Params, 'projectId' | 'sourceId'> }>('/api/projects/:projectId/sources/:sourceId', async request => { sources.remove(request.params.projectId, request.params.sourceId); return { ok: true } })
  app.post<{ Params: Pick<Params, 'projectId'>; Body: { url: string; title?: string; collection_id?: string } }>('/api/projects/:projectId/sources', async request => sources.add(request.params.projectId, request.body.url, request.body.title, request.body.collection_id))
  app.post<{ Params: Pick<Params, 'projectId'> }>('/api/projects/:projectId/kindle-books', { bodyLimit: 10_000 }, async request => sources.addKindle(request.params.projectId, request.body))
  app.post<{ Params: Pick<Params, 'projectId'>; Querystring: { collection_id?: string } }>('/api/projects/:projectId/sources/upload', async request => {
    projects.resolve(request.params.projectId)
    const file = await request.file()
    if (!file) throw new PdfpalError('FILE_REQUIRED', 'Choose a PDF file to import.', 2)
    const bytes = await file.toBuffer()
    return sources.add(request.params.projectId, { filename: file.filename, bytes }, undefined, request.query.collection_id)
  })
  app.post<{ Body: { url: string; project_id: string; source_id?: string; collection_id?: string } }>('/api/extract', async request => {
    if (request.body.source_id) {
      await sources.reindex(request.body.project_id, request.body.source_id, true)
      return sources.resolve(request.body.project_id, request.body.source_id)
    }
    return sources.add(request.body.project_id, request.body.url, undefined, request.body.collection_id)
  })
  app.get<{ Params: Pick<Params, 'projectId' | 'sourceId'> }>('/api/projects/:projectId/sources/:sourceId/file', async (request, reply) => {
    const source = sources.resolve(request.params.projectId, request.params.sourceId)
    if (source.type === 'kindle') throw new PdfpalError('KINDLE_LINK', 'Open this book in Kindle for Web.', 2)
    const local = sources.pdfPath(source)
    if (local) return reply.type('application/pdf').send(fs.createReadStream(local))
    // URL-only sources from pre-TypeScript databases remain readable. New
    // sources always have a managed copy, so this is a compatibility path.
    if (source.url) {
      const resolved = await resolvePdf(source.url)
      return reply.type('application/pdf').send(resolved.bytes)
    }
    throw new PdfpalError('PDF_NOT_STORED', 'PDF file is not stored locally', 3)
  })
  app.get<{ Querystring: { url: string } }>('/api/proxy-pdf', async (request, reply) => {
    const result = await resolvePdf(request.query.url)
    return reply.type('application/pdf').send(result.bytes)
  })

  app.post<{ Body: { message: string; project_id: string; source_id?: string; active_source_ids?: string[]; collection_id?: string; agent?: AgentName; model?: string; effort?: string; selection_page?: number } }>('/api/chat', async (request, reply) => {
    const effort = reasoningEffortSchema.optional().parse(request.body.effort)
    const selectors = request.body.source_id ? [request.body.source_id] : request.body.active_source_ids
    // Optional: the reader sends the page an attached selection came from.
    const page = request.body.selection_page
    const selectionPage = typeof page === 'number' && Number.isInteger(page) && page > 0 ? page : undefined
    if (request.body.agent === 'chatgpt') {
      reply.hijack(); reply.raw.writeHead(200, { 'content-type':'text/event-stream', 'cache-control':'no-cache' })
      try {
        const result = await chat.ask(request.body.project_id, request.body.message, { sourceSelectors: selectors, collectionSelector: request.body.collection_id, agent: 'chatgpt', model: request.body.model, effort, selectionPage,
          onDelta: text => { if (!reply.raw.destroyed) reply.raw.write(`data: ${JSON.stringify({text})}\n\n`) } })
        if (!reply.raw.destroyed) reply.raw.write(`data: ${JSON.stringify({text: result.answer, sources: result.sources})}\n\n`)
      } catch (e) { if (!reply.raw.destroyed) reply.raw.write(`data: ${JSON.stringify({error: (e as Error).message})}\n\n`) }
      reply.raw.end('data: [DONE]\n\n');return
    }
    const result = await chat.ask(request.body.project_id, request.body.message, { sourceSelectors: selectors, collectionSelector: request.body.collection_id, agent: request.body.agent, model: request.body.model, effort, selectionPage })
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    reply.raw.write(`data: ${JSON.stringify({ text: result.answer, sources: result.sources })}\n\n`)
    reply.raw.end('data: [DONE]\n\n')
  })
  app.get<{ Params: Pick<Params, 'projectId' | 'sourceId'> }>('/api/projects/:projectId/sources/:sourceId/chat', async request => ({ messages: chat.history(request.params.projectId, request.params.sourceId).map(parseSources) }))
  app.get<{ Params: Pick<Params, 'projectId'> }>('/api/projects/:projectId/chat', async request => ({ messages: chat.history(request.params.projectId).map(parseSources) }))
  app.delete<{ Params: Pick<Params, 'projectId' | 'sourceId'> }>('/api/projects/:projectId/sources/:sourceId/chat', async request => clearChat(db, request.params.projectId, request.params.sourceId))
  app.delete<{ Params: Pick<Params, 'projectId'> }>('/api/projects/:projectId/chat', async request => clearChat(db, request.params.projectId, null))
  app.get<{ Params: Pick<Params, 'projectId'> }>('/api/projects/:projectId/chats', async request => db.prepare(`SELECT cs.id,cs.source_id,cs.title,cs.created_at,cs.accessed_at,s.title source_title,
    (SELECT COUNT(*) FROM chat_messages m JOIN chat_sessions h ON h.id=m.session_id WHERE h.project_id=cs.project_id AND h.source_id IS cs.source_id) message_count,
    (SELECT content FROM chat_messages m JOIN chat_sessions h ON h.id=m.session_id WHERE h.project_id=cs.project_id AND h.source_id IS cs.source_id AND role='user' ORDER BY h.created_at,h.id,${messageOrder} LIMIT 1) first_message
    FROM chat_sessions cs LEFT JOIN sources s ON s.id=cs.source_id WHERE cs.project_id=?
    AND cs.id=(SELECT id FROM chat_sessions h WHERE h.project_id=cs.project_id AND h.source_id IS cs.source_id ORDER BY h.accessed_at DESC,h.id LIMIT 1)
    ORDER BY cs.accessed_at DESC`).all(request.params.projectId))

  const retrieval = new RetrievalService(db)
  app.get<{ Params: Pick<Params, 'projectId'>; Querystring: { q?: string; limit?: string } }>('/api/projects/:projectId/search', async request => {
    const project = projects.resolve(request.params.projectId)
    const q = String(request.query.q ?? '').trim()
    if (q.length < 2) return { results: [] }
    return { results: retrieval.search(project.id, q, [], Math.min(Number(request.query.limit ?? 20), 50)) }
  })
  app.get<{ Params: Pick<Params, 'projectId'> }>('/api/projects/:projectId/highlights', async request => listHighlights(db, projects.resolve(request.params.projectId).id))

  registerCollectionRoutes(app, collections)
  registerDocumentRoutes(app, notes)
  registerAnnotationRoutes(app, db)
  registerResearchRoutes(app, db, config)
  // Opt-in, English only: the model loads in the background and every lookup
  // keeps dictionary order until it is ready.
  const contextual = new ContextualService(config, options.contextual)
  await contextual.init()
  registerDictionaryRoutes(app, contextual)
  registerVisualRoutes(app, visuals)
  registerShareCardRoutes(app, shareCards)
  registerIdeaMapRoutes(app, ideaMaps)
  const kindle = await registerExtensionRoutes(app, db, config, visuals)
  await registerExtensionManagement(app, db)
  app.addHook('onSend', async (request, reply) => {
    if (request.url.split('?')[0]?.startsWith('/extensions')) {
      reply.header('Content-Security-Policy', "frame-ancestors 'none'")
      reply.header('X-Frame-Options', 'DENY')
      reply.header('Referrer-Policy', 'no-referrer')
    }
  })

  const frontend = [fileURLToPath(new URL('../../frontend/dist', import.meta.url))].find(candidate => fs.existsSync(path.join(candidate, 'index.html')))
  if (frontend) {
    await app.register(staticPlugin, { root: frontend, wildcard: false })
    app.setNotFoundHandler((request, reply) => request.url.startsWith('/api/') ? reply.status(404).send({ detail: 'Not Found' }) : reply.sendFile('index.html'))
  }
  app.addHook('onClose', async () => { await closeCloud(); await kindle.close(); await visuals.close(); await shareCards.close(); await ideaMaps.close(); db.close() })
  return app
}

function parseSources(row: { sources_used: string } & Record<string, unknown>) {
  try { return { ...row, sources_used: JSON.parse(row.sources_used || '[]') } } catch { return { ...row, sources_used: [] } }
}

function clearChat(db: import('better-sqlite3').Database, projectId: string, sourceId: string | null) {
  const ids=(db.prepare('SELECT id FROM chat_sessions WHERE project_id=? AND source_id IS ?').all(projectId,sourceId) as {id:string}[]).map(r=>r.id)
  if(ids.length)trashDelete(db,'chat',ids[0]!,'Saved conversation',()=>db.prepare('DELETE FROM chat_sessions WHERE project_id=? AND source_id IS ?').run(projectId,sourceId),ids.slice(1))
  return { ok: true }
}

function registerCollectionRoutes(app: any, collections: CollectionService) {
  app.get('/api/projects/:projectId/collections', async (request: any) => collections.list(request.params.projectId))
  app.post('/api/projects/:projectId/collections', async (request: any) => collections.create(request.params.projectId, request.body.name ?? 'New Collection', request.body.parent_id ?? undefined))
  app.patch('/api/projects/:projectId/collections/:id', async (request: any) => {
    const { projectId, id } = request.params, body = request.body
    if (body.name !== undefined) collections.rename(projectId, id, body.name)
    if ('parent_id' in body) collections.move(projectId, id, body.parent_id ?? null)
    if (body.position !== undefined) collections.reorder(projectId, id, body.position)
    return { ok: true }
  })
  app.delete('/api/projects/:projectId/collections/:id', async (request: any) => { collections.delete(request.params.projectId, request.params.id); return { ok: true } })
}

function registerDocumentRoutes(app: Awaited<ReturnType<typeof import('fastify')['default']>>, notes: NoteService) {
  const preview = (n: { content: string }) => ({ ...n, content: undefined, preview: n.content.slice(0, 200) })
  app.get('/api/projects/:projectId/notes', async (request: any) => notes.list(request.params.projectId).map(preview))
  app.post('/api/projects/:projectId/notes', async (request: any) => {
    const body = request.body
    return { id: notes.create(request.params.projectId, { title: body.title, content: body.content, sourceSelector: body.source_id ?? undefined }).id }
  })
  app.get('/api/projects/:projectId/notes/:id', async (request: any) => notes.resolve(request.params.projectId, request.params.id))
  app.put('/api/projects/:projectId/notes/:id', async (request: any) => {
    const updated = notes.update(request.params.projectId, request.params.id, { title: request.body.title, content: request.body.content, expectedUpdatedAt: request.body.expected_updated_at })
    return { ok: true, updated_at: updated.updated_at }
  })
  app.delete('/api/projects/:projectId/notes/:id', async (request: any) => { notes.delete(request.params.projectId, request.params.id); return { ok: true } })
  app.get('/api/projects/:projectId/sources/:sourceId/notes', async (request: any) => notes.listBySource(request.params.projectId, request.params.sourceId).map(preview))
}

function parseAnnotation(row: any): any {
  if (!row) return row
  return { ...row, rects: row.rects ? JSON.parse(row.rects) : null }
}

function registerAnnotationRoutes(app: any, db: import('better-sqlite3').Database) {
  app.get('/api/projects/:projectId/sources/:sourceId/annotations', async (request: any) =>
    (db.prepare('SELECT * FROM annotations WHERE project_id=? AND source_id=? ORDER BY page_number,y1').all(request.params.projectId, request.params.sourceId) as any[]).map(parseAnnotation))
  app.post('/api/projects/:projectId/sources/:sourceId/annotations', async (request: any) => {
    const id = randomUUID(), body = request.body
    db.prepare('INSERT INTO annotations(id,source_id,project_id,page_number,x1,y1,x2,y2,text,color,rects,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id, request.params.sourceId, request.params.projectId, body.page_number, body.x1, body.y1, body.x2, body.y2, body.text, body.color ?? 'yellow', body.rects ? JSON.stringify(body.rects) : null, now())
    return parseAnnotation(db.prepare('SELECT * FROM annotations WHERE id=?').get(id))
  })
  app.patch('/api/projects/:projectId/sources/:sourceId/annotations/:id', async (request: any) => { db.prepare('UPDATE annotations SET color=? WHERE id=? AND source_id=? AND project_id=?').run(request.body.color, request.params.id, request.params.sourceId, request.params.projectId); return parseAnnotation(db.prepare('SELECT * FROM annotations WHERE id=? AND source_id=? AND project_id=?').get(request.params.id, request.params.sourceId, request.params.projectId)) })
  app.delete('/api/projects/:projectId/sources/:sourceId/annotations/:id', async (request: any, reply: any) => { const row=db.prepare('SELECT id FROM annotations WHERE id=? AND source_id=? AND project_id=?').get(request.params.id, request.params.sourceId, request.params.projectId) as {id:string}|undefined;if(row)trashDelete(db,'highlight',row.id,'Highlight',()=>db.prepare('DELETE FROM annotations WHERE id=?').run(row.id)); reply.status(204).send() })
}

function registerResearchRoutes(app: any, db: import('better-sqlite3').Database, config: PdfpalConfig) {
  app.get('/api/search/papers', async (request: any) => {
    const q = String(request.query.q ?? '').trim(); if (q.length < 3) throw new PdfpalError('QUERY_TOO_SHORT', 'Query too short', 2)
    const response = await fetch(`https://api.openalex.org/works?search=${encodeURIComponent(q)}&per-page=${Math.min(Number(request.query.limit ?? 20), 30)}`, { signal: AbortSignal.timeout(15_000) })
    if (!response.ok) return { results: [], error: `OpenAlex HTTP ${response.status}` }
    const data = await response.json() as any
    return { results: (data.results ?? []).map((work: any) => {
      const arxivLocation = (work.locations ?? []).find((location: any) => {
        const value = `${location.landing_page_url ?? ''} ${location.pdf_url ?? ''}`
        return /arxiv\.org\/(?:abs|pdf)\//i.test(value)
      })
      const arxivUrl = arxivLocation?.landing_page_url || arxivLocation?.pdf_url
      return { title: work.title, authors: (work.authorships ?? []).map((a: any) => a.author?.display_name).filter(Boolean).join(', '), year: work.publication_year, venue: work.primary_location?.source?.display_name, citation_count: work.cited_by_count, arxiv_url: arxivUrl, pdf_url: work.best_oa_location?.pdf_url }
    }) }
  })
  app.get('/api/projects/:projectId/sources/:sourceId/related', async (request: any) => relatedPapers(db, request.params.projectId, request.params.sourceId, config.semanticScholarApiKey, request.query.refresh === 'true'))
}

export async function startServer(config: PdfpalConfig, options: { openBrowser: boolean }): Promise<void> {
  const { startRuntime } = await import('./runtime.js')
  const runtime = await startRuntime(config)
  const stop = () => { void runtime.close().then(() => process.exit(0)) }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const url = `http://localhost:${config.port}`
  process.stdout.write(`pdfpal: running at ${url}\n`)
  if (options.openBrowser) await open(url).catch(() => process.stderr.write(`pdfpal: open ${url} in your browser\n`))
}
