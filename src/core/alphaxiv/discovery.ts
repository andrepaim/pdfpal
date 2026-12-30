import { randomUUID } from 'node:crypto'
import type { Database } from 'better-sqlite3'
import type { AlphaRequest, Candidate, Paper, Receipt, Snapshot } from '../../shared/alphaxiv.js'
import type { PdfpalConfig } from '../config.js'
import type { SourceService } from '../sources.js'
import type { Source } from '../types.js'
import { sourceArxivIdentity } from '../paper-identity.js'
import { arxivMetadata, downloadPaper } from '../arxiv-metadata.js'
import { AlphaAuth } from './auth.js'
import { AlphaError, type Method } from './client.js'
import { normalizeFeed, normalizeLibrary, normalizeSimilar } from './normalize.js'

type Handle = { project: string; paper: Paper; expires: number }
type Job = { project: string; key: string; promise: Promise<Receipt>; result?: Receipt }
type SnapshotData = { papers: Paper[]; omitted: number }
type Local = Pick<Source, 'id' | 'url' | 'original_location' | 'local_path' | 'pages' | 'content_hash'>
function trim<T>(map: Map<string, T>, max: number) {
  while (map.size > max) map.delete(map.keys().next().value!)
}
const expired = () => new AlphaError('EXPIRED', 'This preview expired. Refresh and review the paper again.')
const review = () =>
  new AlphaError('VERSION', 'A different or uncertain version is in this project. Review before keeping both.')

export class Discovery {
  private handles = new Map<string, Handle>()
  private snapshots = new Map<string, { data: unknown; fetched: number }>()
  private jobs = new Map<string, Job>()
  private metadata = new Map<
    string,
    { value: Awaited<ReturnType<typeof arxivMetadata>>[number]; expires: number }
  >()
  readonly auth: AlphaAuth
  constructor(
    config: PdfpalConfig,
    private db: Database,
    private sources: SourceService,
    private changed: () => void,
  ) {
    this.auth = new AlphaAuth(config, () => {
      this.handles.clear()
      this.snapshots.clear()
      this.jobs.clear()
      this.metadata.clear()
    })
  }
  private destination(project: string, collection?: string | null) {
    if (
      !this.db.prepare('SELECT 1 FROM projects WHERE id=?').get(project) ||
      (collection &&
        !this.db.prepare('SELECT 1 FROM collections WHERE project_id=? AND id=?').get(project, collection))
    )
      throw new AlphaError('DESTINATION', 'The destination changed. Choose a project and collection again.')
  }
  private local(project: string) {
    const rows = this.db
      .prepare(
        "SELECT id,url,original_location,local_path,pages,content_hash FROM sources WHERE project_id=? AND type='pdf'",
      )
      .all(project) as Local[]
    return rows.flatMap((row) => {
      const identity = sourceArxivIdentity(row)
      return identity ? [{ ...row, ...identity }] : []
    })
  }
  private cards(project: string, ids: string[]): Candidate[] {
    const local = this.local(project)
    return ids.map((id) => {
      const p = this.handle(project, id)
      const matches = local
        .filter((l) => l.workId === p.workId)
        .map((l) => ({ id: l.id, revision: l.version, available: !!this.sources.pdfPath(l) }))
      const same = p.revision && matches.some((m) => m.revision === p.revision && m.available)
      return {
        ...p,
        id,
        matches,
        state: !p.workId
          ? p.link
            ? 'link_only'
            : 'unavailable'
          : same
            ? 'existing'
            : !p.revision
              ? 'needs_lookup'
              : matches.length
                ? 'review_version'
                : 'ready',
      }
    })
  }
  private handle(project: string, id: string) {
    const item = this.handles.get(id)
    if (!item || item.project !== project || item.expires < Date.now()) throw expired()
    return item.paper
  }
  private async snapshot(
    key: string,
    name: Method,
    args: Record<string, unknown>,
    refresh: boolean,
    signal: AbortSignal,
  ) {
    const cached = this.snapshots.get(key)
    if (!refresh && cached && Date.now() - cached.fetched < 300000) return cached
    const data = await this.auth.read(name, args, signal)
    signal.throwIfAborted()
    // Validate before caching so a malformed response never displaces a good snapshot.
    if (name === 'get_for_you_feed') normalizeFeed(data)
    else normalizeLibrary(data)
    const value = { data, fetched: Date.now() }
    this.snapshots.set(key, value)
    trim(this.snapshots, 12)
    return value
  }
  async list(
    params: AlphaRequest<'feed' | 'folders' | 'saved' | 'similar'>,
    signal: AbortSignal,
  ): Promise<Snapshot> {
    let result: SnapshotData,
      folders: Snapshot['folders'] = [],
      fetched = Date.now(),
      warning: string | undefined
    if ('projectId' in params) this.destination(params.projectId)
    if ('question' in params) {
      const { question, keywords, priority, sourceId, projectId } = params
      const seed = this.db
        .prepare('SELECT url,original_location FROM sources WHERE project_id=? AND id=?')
        .get(projectId, sourceId) as Local | undefined
      if (!seed) throw expired()
      const work = sourceArxivIdentity(seed)?.workId
      if (!work) warning = 'The original paper could not be identified and may appear in results.'
      const data = await this.auth.read(
        'discover_papers',
        { question, keywords, difficulty: 3, ...(priority ? { prioritize: priority } : {}) },
        signal,
      )
      signal.throwIfAborted()
      result = normalizeSimilar(data, work)
    } else if ('limit' in params) {
      const value = await this.snapshot(
        'feed' + params.limit,
        'get_for_you_feed',
        { limit: params.limit },
        params.refresh,
        signal,
      )
      fetched = value.fetched
      result = normalizeFeed(value.data)
    } else {
      const saved = 'folderIds' in params
      const value = await this.snapshot(
        saved ? 'saved' : 'folders',
        'list_library',
        saved ? { include_papers: true } : {},
        params.refresh,
        signal,
      )
      fetched = value.fetched
      const library = normalizeLibrary(
        value.data,
        saved ? params.folderIds : undefined,
        saved && params.includeChildren,
      )
      folders = library.folders
      result = library
    }
    signal.throwIfAborted()
    if (!('projectId' in params)) return { cards: [], folders, omitted: 0, fetched }
    if (result.papers.length > 2000)
      throw new AlphaError('TOO_MANY', 'Select fewer folders to preview at most 2,000 papers.')
    const ids = result.papers.map((paper) => {
      const id = randomUUID()
      this.handles.set(id, { paper, project: params.projectId, expires: Date.now() + 1800000 })
      return id
    })
    trim(this.handles, 4000)
    return { cards: this.cards(params.projectId, ids), folders, omitted: result.omitted, fetched, warning }
  }
  async resolve({ projectId, candidateIds }: AlphaRequest<'resolve'>, signal: AbortSignal) {
    this.destination(projectId)
    const papers = candidateIds.map((id) => this.handle(projectId, id))
    const key = (p: Paper) => p.workId + (p.revision ? 'v' + p.revision : '')
    const ids = [
      ...new Set(
        papers.filter((p) => p.workId && (this.metadata.get(key(p))?.expires ?? 0) < Date.now()).map(key),
      ),
    ]
    if (ids.length) {
      const rows = await arxivMetadata(ids, signal, this.auth.io.request)
      signal.throwIfAborted()
      for (const id of ids) {
        const value = rows.find((r) => r.workId === id || r.workId + 'v' + r.revision === id)
        if (value) this.metadata.set(id, { value, expires: Date.now() + 1800000 })
      }
      trim(this.metadata, 4000)
    }
    let missing = 0
    for (const paper of papers) {
      const row = this.metadata.get(key(paper))
      if (!row) {
        missing++
        continue
      }
      Object.assign(paper, row.value)
    }
    return { cards: this.cards(projectId, candidateIds), missing }
  }
  status({ projectId, operationId }: AlphaRequest<'import-status'>): Receipt {
    const job = this.jobs.get(operationId)
    if (!job || job.project !== projectId) return { status: 'unknown' }
    return job.result ?? { status: 'running' }
  }
  import(input: AlphaRequest<'import'>) {
    const { operationId, projectId } = input
    const key = JSON.stringify(input)
    const existing = this.jobs.get(operationId)
    if (existing) {
      if (existing.key !== key) throw new AlphaError('CONFLICT', 'The import details changed. Review again.')
      return existing.promise
    }
    if (this.jobs.size >= 500) {
      const old = [...this.jobs].find(([, job]) => job.result)
      if (!old) throw new AlphaError('BUSY', 'Wait for the current imports to finish.')
      this.jobs.delete(old[0])
    }
    const job: Job = { key, project: projectId, promise: this.commit(input) }
    this.jobs.set(operationId, job)
    job.promise.then(
      (result) => {
        job.result = result
      },
      () => {
        job.result = { status: 'failed' }
      },
    )
    return job.promise
  }
  private async commit(input: AlphaRequest<'import'>): Promise<Receipt> {
    const { projectId, collectionId, candidateId, revision, keepBoth, generation } = input
    this.destination(projectId, collectionId)
    const p = this.handle(projectId, candidateId)
    if (!p.workId || p.revision !== revision) throw expired()
    const matches = () => this.local(projectId).filter((row) => row.workId === p.workId)
    const local = matches()
    const same = local.find((row) => row.version === revision && this.sources.pdfPath(row))
    if (same) return { status: 'existing', sourceId: same.id, pages: same.pages ?? undefined }
    if (!keepBoth && local.some((row) => row.version !== revision)) throw review()
    const file = await downloadPaper(p.workId, revision, this.auth.signal, this.auth.io.request)
    this.auth.check(generation)
    this.destination(projectId, collectionId)
    const sourceId = randomUUID()
    const source = await this.sources.add(projectId, file, p.title || p.workId, collectionId ?? undefined, {
      sourceId,
      deduplicate: true,
      beforeInsert: () => {
        if (matches().length && !keepBoth) throw review()
      },
      committed: () => this.auth.check(generation),
    })
    this.changed()
    return {
      status: sourceId === source.id ? 'added' : 'existing',
      sourceId: source.id,
      pages: source.pages ?? undefined,
      searchable: !!source.pdf_text?.trim(),
    }
  }
}
