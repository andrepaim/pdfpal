import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { trashDelete } from './trash.js'
import { acquireFilesLease } from './locking.js'
import path from 'node:path'
import type { Database } from 'better-sqlite3'
import type { PdfpalConfig } from './config.js'
import { extractPdf, resolvePdf, storePdf } from './pdf.js'
import { sourceArxivIdentity } from './paper-identity.js'
import { titleFromUrl } from './research.js'
import { CollectionService } from './collections.js'
import { ProjectService } from './projects.js'
import { RetrievalService } from './retrieval.js'
import type { Source } from './types.js'
import { PdfpalError } from './types.js'
import { z } from 'zod'
import { kindleBookUrl } from '../shared/kindle-book.js'

const now = () => new Date().toISOString()

export class SourceService {
  private readonly projects: ProjectService
  private readonly retrieval: RetrievalService
  private readonly collections: CollectionService

  constructor(private readonly db: Database, private readonly config: PdfpalConfig) {
    this.projects = new ProjectService(db)
    this.retrieval = new RetrievalService(db)
    this.collections = new CollectionService(db)
  }

  list(projectSelector: string): Source[] {
    const project = this.projects.resolve(projectSelector)
    return this.db.prepare('SELECT * FROM sources WHERE project_id=? ORDER BY created_at DESC').all(project.id) as Source[]
  }

  resolve(projectSelector: string, selector: string): Source {
    const project = this.projects.resolve(projectSelector)
    const exact = this.db.prepare('SELECT * FROM sources WHERE project_id=? AND id=?').get(project.id, selector) as Source | undefined
    if (exact) return exact
    const matches = this.db.prepare('SELECT * FROM sources WHERE project_id=? AND title=? COLLATE NOCASE ORDER BY created_at').all(project.id, selector) as Source[]
    if (!matches.length) throw new PdfpalError('SOURCE_NOT_FOUND', `Source not found: ${selector}`, 3)
    if (matches.length > 1) throw new PdfpalError('AMBIGUOUS_SOURCE', `Source title is ambiguous: ${selector}`, 4, matches.map(({ id, title }) => ({ id, title })))
    return matches[0]!
  }

  addKindle(projectSelector: string, input: unknown): Source {
    const project = this.projects.resolve(projectSelector)
    const book = z.object({ url: z.string().max(4000), title: z.string().trim().min(1).max(1000),
      author: z.string().trim().max(1000).default(''), collection_id: z.string().optional() }).strict().parse(input)
    let normalized: ReturnType<typeof kindleBookUrl>
    try { normalized = kindleBookUrl(book.url) }
    catch (error) { throw new PdfpalError('INVALID_KINDLE_URL', (error as Error).message, 2) }
    const collectionId = book.collection_id ? this.collections.resolve(project.id, book.collection_id).id : null
    const existing = this.db.prepare("SELECT * FROM sources WHERE project_id=? AND type='kindle' AND kindle_book_key=?").get(project.id, normalized.key) as Source | undefined
    if (existing) return existing
    const id = randomUUID(), timestamp = now()
    this.db.transaction(() => {
      this.db.prepare(`INSERT INTO sources(id,project_id,type,url,title,author,kindle_book_key,pages,created_at,accessed_at,collection_id)
        VALUES (?,?,'kindle',?,?,?,?,0,?,?,?)`).run(id, project.id, normalized.url, book.title, book.author, normalized.key, timestamp, timestamp, collectionId)
      this.db.prepare('UPDATE projects SET accessed_at=? WHERE id=?').run(timestamp, project.id)
    })()
    return this.resolve(project.id, id)
  }

  kindleProjects(url: string): Array<{ project_id: string; source_id: string }> {
    let key: string
    try { key = kindleBookUrl(url).key }
    catch { return [] }
    return this.db.prepare("SELECT project_id, id AS source_id FROM sources WHERE type='kindle' AND kindle_book_key=?").all(key) as Array<{ project_id: string; source_id: string }>
  }

  async add(projectSelector: string, location: string | { filename: string; bytes: Buffer; verifiedUrl?: string }, title?: string, collectionSelector?: string,
    operation?: { sourceId: string; deduplicate?: boolean; beforeInsert?: () => void; committed: (source: Source) => void }): Promise<Source> {
    const project = this.projects.resolve(projectSelector)
    const collectionId = collectionSelector ? this.collections.resolve(project.id, collectionSelector).id : null
    const id = operation?.sourceId ?? randomUUID()
    const isUrl = typeof location === 'string' && /^https?:\/\//i.test(location)
    let bytes: Buffer
    let url: string | null = null
    let originalLocation = typeof location === 'string' ? location : null
    const filename = typeof location === 'string' ? location : location.filename
    if (typeof location !== 'string') {
      if (operation && location.verifiedUrl) url = originalLocation = location.verifiedUrl
      bytes = location.bytes
      if (bytes.subarray(0, 4).toString() !== '%PDF') throw new PdfpalError('NOT_A_PDF', 'The uploaded file is not a PDF', 2)
    } else if (isUrl) {
      const resolved = await resolvePdf(location)
      bytes = resolved.bytes
      url = resolved.url
    } else {
      const absolute = path.resolve(location)
      if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) throw new PdfpalError('FILE_NOT_FOUND', `PDF file not found: ${location}`, 3)
      bytes = fs.readFileSync(absolute)
      originalLocation = absolute
      if (bytes.subarray(0, 4).toString() !== '%PDF') throw new PdfpalError('NOT_A_PDF', `File is not a PDF: ${location}`, 2)
    }
    const extracted = await extractPdf(bytes)
    const timestamp = now()
    // Prefer a clean catalogue title for arXiv/DOI links; the PDF's own
    // first-line heuristic often bleeds authors and affiliations into the title.
    const catalogueTitle = isUrl && !title?.trim() ? await titleFromUrl(filename, this.config.semanticScholarApiKey) : null
    const sourceTitle = title?.trim() || catalogueTitle || extracted.title || (isUrl ? new URL(filename).pathname.split('/').filter(Boolean).at(-1) : path.basename(filename)) || 'Untitled Source'
    // Serialize the content check with the insert. Multiple aliases can finish downloading together.
    const deduplicate = operation?.deduplicate ?? isUrl
    const hash = deduplicate ? createHash('sha256').update(bytes).digest('hex') : null
    const release = await acquireFilesLease(this.config.dbPath)
    let written: string | undefined
    try {
      return this.db.transaction(() => {
        if (!this.db.prepare('SELECT 1 FROM projects WHERE id=?').get(project.id))
          throw new PdfpalError('PROJECT_NOT_FOUND', 'The destination project was removed.', 3)
        if (collectionId && !this.db.prepare('SELECT 1 FROM collections WHERE project_id=? AND id=?').get(project.id, collectionId))
          throw new PdfpalError('COLLECTION_NOT_FOUND', 'The destination collection was removed.', 3)

        const existing = hash ? this.db.prepare("SELECT * FROM sources WHERE project_id=? AND type='pdf' AND content_hash=? LIMIT 1")
          .get(project.id, hash) as Source | undefined : undefined
        if (existing) {
          // Re-downloading matching bytes can also restore a missing managed file.
          if (!this.pdfPath(existing)) {
            written = storePdf(bytes, this.config.filesDir, existing.id).localPath
            existing.local_path = path.basename(written)
            existing.pdf_text = extracted.text
            existing.pages = extracted.pages
            this.db.prepare('UPDATE sources SET local_path=?,pdf_text=?,pages=? WHERE id=?')
              .run(existing.local_path, extracted.text, extracted.pages, existing.id)
            this.retrieval.index(existing.id, extracted.text)
          }
          operation?.committed(existing)
          return existing
        }

        operation?.beforeInsert?.()
        const stored = storePdf(bytes, this.config.filesDir, id)
        written = stored.localPath
        const source: Source = {
          id, project_id: project.id, type: 'pdf', url, title: sourceTitle, pdf_text: extracted.text,
          pages: extracted.pages, last_page_read: 1, created_at: timestamp, accessed_at: timestamp, original_location: originalLocation,
          local_path: path.basename(stored.localPath), media_type: 'application/pdf', byte_size: bytes.length, content_hash: stored.hash,
          collection_id: collectionId,
        }
        this.db.prepare(`INSERT INTO sources(id,project_id,type,url,title,pdf_text,pages,last_page_read,created_at,accessed_at,
          original_location,local_path,media_type,byte_size,content_hash,collection_id)
          VALUES (@id,@project_id,@type,@url,@title,@pdf_text,@pages,@last_page_read,@created_at,@accessed_at,
          @original_location,@local_path,@media_type,@byte_size,@content_hash,@collection_id)`).run(source)
        this.retrieval.index(id, extracted.text)
        this.db.prepare('UPDATE projects SET accessed_at=? WHERE id=?').run(timestamp, project.id)
        operation?.committed(source)
        return source
      }).immediate()
    } catch (error) {
      if (written) fs.rmSync(written, { force: true })
      throw error
    } finally { release() }
  }

  rename(projectSelector: string, sourceSelector: string, title: string): Source {
    const source = this.resolve(projectSelector, sourceSelector)
    if (!title.trim()) throw new PdfpalError('INVALID_TITLE', 'Source title cannot be empty', 2)
    this.db.prepare('UPDATE sources SET title=?, accessed_at=? WHERE id=?').run(title.trim(), now(), source.id)
    return this.resolve(source.project_id, source.id)
  }

  move(projectSelector: string, sourceSelector: string, targetProjectSelector: string): Source {
    const source = this.resolve(projectSelector, sourceSelector)
    const target = this.projects.resolve(targetProjectSelector)
    if (source.project_id === target.id) throw new PdfpalError('SAME_PROJECT', 'Source is already in the target project', 4)
    if (source.type === 'kindle' && this.kindleProjects(source.url!).some(book => book.project_id === target.id)) {
      throw new PdfpalError('DUPLICATE_KINDLE_BOOK', 'This Kindle book is already in the target project.', 4)
    }
    this.db.transaction(() => {
      // Collections are project-scoped, so a cross-project move unfiles the source.
      this.db.prepare('UPDATE sources SET project_id=?, collection_id=NULL, accessed_at=? WHERE id=?').run(target.id, now(), source.id)
      this.db.prepare('UPDATE notes SET project_id=? WHERE source_id=?').run(target.id, source.id)
      this.db.prepare('UPDATE annotations SET project_id=? WHERE source_id=?').run(target.id, source.id)
      this.db.prepare('UPDATE chat_sessions SET project_id=? WHERE source_id=?').run(target.id, source.id)
    })()
    return this.resolve(target.id, source.id)
  }

  /** File a source into a collection, or unfile it when `collectionSelector` is null. */
  setCollection(projectSelector: string, sourceSelector: string, collectionSelector: string | null): Source {
    const source = this.resolve(projectSelector, sourceSelector)
    const collectionId = collectionSelector ? this.collections.resolve(source.project_id, collectionSelector).id : null
    this.db.prepare('UPDATE sources SET collection_id=?, accessed_at=? WHERE id=?').run(collectionId, now(), source.id)
    return { ...source, collection_id: collectionId }
  }

  setLastPageRead(projectSelector: string, sourceSelector: string, page: number): Source {
    const source = this.resolve(projectSelector, sourceSelector)
    const lastPage = Math.max(1, source.pages)
    if (!Number.isInteger(page) || page < 1 || page > lastPage) {
      throw new PdfpalError('INVALID_PAGE', `Page must be an integer between 1 and ${lastPage}`, 2)
    }
    this.db.prepare('UPDATE sources SET last_page_read=?, accessed_at=? WHERE id=?').run(page, now(), source.id)
    return this.resolve(source.project_id, source.id)
  }

  remove(projectSelector: string, sourceSelector: string): Source {
    const source = this.resolve(projectSelector, sourceSelector)
    trashDelete(this.db,'source',source.id,source.title??'Paper',()=>this.db.prepare('DELETE FROM sources WHERE id=?').run(source.id))
    return source
  }

  async reindex(projectSelector: string, sourceSelector?: string, refetch = false): Promise<number> {
    const targets = sourceSelector ? [this.resolve(projectSelector, sourceSelector)] : this.list(projectSelector)
    let total = 0
    for (const source of targets) {
      if (source.type === 'kindle') continue
      let text = source.pdf_text ?? ''
      if (refetch) {
        const location = source.url ?? source.original_location ?? this.pdfPath(source)
        if (!location) throw new PdfpalError('SOURCE_UNAVAILABLE', `No retrievable location for ${source.title ?? source.id}`)
        const bytes = /^https?:\/\//.test(location) ? (await resolvePdf(location)).bytes : fs.readFileSync(location)
        if (sourceArxivIdentity(source) && source.content_hash &&
            createHash('sha256').update(bytes).digest('hex') !== source.content_hash) {
          throw new PdfpalError('PAPER_CONTENT_CHANGED', 'This paper has changed. Import it separately to preserve the current PDF and highlights.', 4)
        }
        const extracted = await extractPdf(bytes)
        const release=await acquireFilesLease(this.config.dbPath)
        try {
        if(!this.db.prepare('SELECT 1 FROM sources WHERE id=?').get(source.id))throw new PdfpalError('SOURCE_NOT_FOUND','This paper was removed before its file update finished.',3)
        const stored = storePdf(bytes, this.config.filesDir, source.id)
        text = extracted.text
        this.db.transaction(()=>{
        this.db.prepare(`UPDATE sources SET pdf_text=?, pages=?, local_path=?, byte_size=?, content_hash=?,
          last_page_read=MIN(last_page_read, ?), accessed_at=? WHERE id=?`)
          .run(text, extracted.pages, path.basename(stored.localPath), bytes.length, stored.hash,
            Math.max(1, extracted.pages), now(), source.id)
        total+=this.retrieval.index(source.id,text)
        })()
        } finally {release()}
        continue
      }
      total += this.retrieval.index(source.id, text)
    }
    return total
  }

  pdfPath(source: Pick<Source, 'local_path'>): string | null {
    if (!source.local_path) return null
    const candidate = path.join(this.config.filesDir, path.basename(source.local_path))
    return fs.existsSync(candidate) ? candidate : null
  }
}
