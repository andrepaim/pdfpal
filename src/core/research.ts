import type { Database } from 'better-sqlite3'
import { arxivFromUrl, sourceArxivIdentity } from './paper-identity.js'
import { PdfpalError } from './types.js'

const S2_BASE = 'https://api.semanticscholar.org/graph/v1'
const S2_FIELDS = 'title,authors,year,externalIds,openAccessPdf,venue,citationCount'
const OPENALEX_BASE = 'https://api.openalex.org'
const OPENALEX_FOCAL_FIELDS = 'id,title,display_name,referenced_works'
const OPENALEX_RELATED_FIELDS = 'id,title,display_name,authorships,publication_year,best_oa_location,locations,ids'
const REFERENCE_LIMIT = 200
const CITATION_LIMIT = 20
// Both providers cap a single response well below REFERENCE_LIMIT, so a paper
// with a long bibliography has to be assembled from several requests.
const S2_PAGE_SIZE = 100
const OPENALEX_ID_BATCH = 50

// Semantic Scholar's unauthenticated quota is small and shared per IP, not
// per caller — an optional key (free from semanticscholar.org) is scoped to
// this app instead and raises the limit substantially.
function s2Headers(apiKey: string): HeadersInit | undefined {
  return apiKey ? { 'x-api-key': apiKey } : undefined
}

// Semantic Scholar answers 429 when the shared unauthenticated pool is busy,
// often for only a second or two. Retry a few times before giving up, and
// honour Retry-After when it is sent. A key allows one request per second
// across all endpoints, so keyed requests are spaced out instead of sent back
// to back. Exported so tests can shorten the waits.
export const s2RateLimit = { retryDelaysMs: [1_000, 2_000, 4_000], maxRetryAfterMs: 10_000, keyedIntervalMs: 1_100,
  // A background job keeps trying at a steady pace for a few minutes: when the shared pool is busy, any one request
  // may be refused and the next accepted.
  patientEveryMs: 4_000, patientForMs: 180_000 }
let nextKeyedRequestAt = 0

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason)
  const stop = () => { clearTimeout(timer); reject(signal!.reason) }
  const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve() }, ms)
  signal?.addEventListener('abort', stop, { once: true })
})

function retryAfterMs(response: Response): number | null {
  const header = response.headers.get('retry-after')
  if (!header) return null
  const seconds = Number(header)
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now()
  return Number.isFinite(ms) && ms >= 0 ? Math.min(ms, s2RateLimit.maxRetryAfterMs) : null
}

type S2Options = { delaysMs?: number[]; until?: number; signal?: AbortSignal; body?: unknown }

/** Fetch from Semantic Scholar, retrying while it answers 429: after each of `delaysMs`, or steadily up to the time `until`. */
async function s2Fetch(url: string, apiKey: string, timeoutMs: number, { delaysMs = s2RateLimit.retryDelaysMs, until, signal, body }: S2Options = {}): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    if (apiKey) {
      // Timers can wake together after PDF extraction blocks the event loop.
      // Claim the slot immediately before dispatch, rechecking after each wait.
      while (performance.now() < nextKeyedRequestAt) {
        await sleep(Math.ceil(nextKeyedRequestAt - performance.now()), signal)
      }
      signal?.throwIfAborted()
      nextKeyedRequestAt = performance.now() + s2RateLimit.keyedIntervalMs
    }
    const timeout = AbortSignal.timeout(timeoutMs)
    const response = await fetch(url, {
      headers: body ? { ...s2Headers(apiKey), 'content-type': 'application/json' } : s2Headers(apiKey),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    })
    if (response.status !== 429) return response
    const wait = retryAfterMs(response) ?? (until ? s2RateLimit.patientEveryMs : delaysMs[attempt] ?? 0)
    if (until ? Date.now() + wait > until : attempt >= delaysMs.length) return response
    await response.body?.cancel()
    await sleep(wait, signal)
  }
}

const RATE_LIMIT_ERROR = 'Semantic Scholar is busy (rate limit) and OpenAlex could not find this paper. Try again in a minute.'
const RATE_LIMIT_OPENALEX_DOWN = 'Semantic Scholar is busy (rate limit) and OpenAlex could not be reached. Try again in a minute.'
const RATE_LIMIT_REFRESH = 'Semantic Scholar is busy (rate limit). Try again in a minute.'

type S2Paper = {
  paperId?: string
  title?: string
  authors?: Array<{ name?: string }>
  year?: number
  externalIds?: { ArXiv?: string }
  openAccessPdf?: { url?: string }
}

type OpenAlexLocation = {
  landing_page_url?: string
  pdf_url?: string
}

type OpenAlexWork = {
  id?: string
  title?: string
  display_name?: string
  authorships?: Array<{ author?: { display_name?: string }; raw_author_name?: string }>
  publication_year?: number
  referenced_works?: string[]
  ids?: { arxiv?: string }
  best_oa_location?: OpenAlexLocation | null
  locations?: OpenAlexLocation[]
}

type RelatedPaper = {
  s2_paper_id: string | null
  title: string
  authors: string
  year: number | null
  arxiv_url: string | null
  pdf_url: string | null
  relation: 'reference' | 'citation'
}

type RelatedOutput = {
  references: RelatedPaper[]
  citations: RelatedPaper[]
}

type RelatedProvider = 'semantic_scholar' | 'openalex'

function emptyOutput(): RelatedOutput {
  return { references: [], citations: [] }
}

function doiFromUrl(value: string): string | null {
  const doi = value.match(/(?:(?:dx\.)?doi\.org\/|\/doi\/(?:pdf\/)?)(10\.\d{4,}\/[^\s?#&]+)/i)?.[1]
  if (!doi) return null
  try { return decodeURIComponent(doi) } catch { return doi }
}

export function paperIdFromUrl(value: string): string | null {
  const arxiv = arxivFromUrl(value)
  if (arxiv) return `arXiv:${arxiv.workId}`
  const doi = doiFromUrl(value)
  return doi ? `DOI:${doi}` : null
}

function normalize(paper: S2Paper, relation: 'reference' | 'citation'): RelatedPaper {
  const arxiv = paper.externalIds?.ArXiv
  return {
    s2_paper_id: paper.paperId ?? null,
    title: paper.title ?? '',
    authors: (paper.authors ?? []).slice(0, 3).map(author => author.name ?? '').filter(Boolean).join(', ') + ((paper.authors?.length ?? 0) > 3 ? ', et al.' : ''),
    year: paper.year ?? null,
    arxiv_url: arxiv ? `https://arxiv.org/abs/${arxiv}` : null,
    pdf_url: paper.openAccessPdf?.url || (arxiv ? `https://arxiv.org/pdf/${arxiv}` : null),
    relation,
  }
}

function openAlexId(value: string | undefined): string | null {
  return value?.match(/(?:^|\/)(W\d+)$/i)?.[1]?.toUpperCase() ?? null
}

function openAlexTitle(paper: OpenAlexWork): string {
  return paper.title?.trim() || paper.display_name?.trim() || ''
}

function arxivUrlFromOpenAlex(paper: OpenAlexWork): string | null {
  const candidates = [
    paper.ids?.arxiv,
    paper.best_oa_location?.landing_page_url,
    paper.best_oa_location?.pdf_url,
    ...(paper.locations ?? []).flatMap(location => [location.landing_page_url, location.pdf_url]),
  ]
  for (const candidate of candidates) {
    if (!candidate) continue
    const paper = arxivFromUrl(candidate)
    if (paper) return 'https://arxiv.org/abs/' + paper.workId + (paper.version ? 'v' + paper.version : '')
  }
  return null
}

function normalizeOpenAlex(paper: OpenAlexWork, relation: 'reference' | 'citation'): RelatedPaper {
  const arxivUrl = arxivUrlFromOpenAlex(paper)
  const pdfUrl = paper.best_oa_location?.pdf_url
    || paper.locations?.find(location => location.pdf_url)?.pdf_url
    || arxivUrl?.replace('/abs/', '/pdf/') || null
  const authors = (paper.authorships ?? [])
    .slice(0, 3)
    .map(authorship => authorship.author?.display_name ?? authorship.raw_author_name ?? '')
    .filter(Boolean)
  const paperId = openAlexId(paper.id)
  return {
    // This column predates the OpenAlex fallback. Prefix the ID so cached
    // rows retain the provider and never collide with a Semantic Scholar ID.
    s2_paper_id: paperId ? `openalex:${paperId}` : null,
    title: openAlexTitle(paper),
    authors: authors.join(', ') + ((paper.authorships?.length ?? 0) > 3 ? ', et al.' : ''),
    year: paper.publication_year ?? null,
    arxiv_url: arxivUrl,
    pdf_url: pdfUrl,
    relation,
  }
}

/**
 * Best-effort clean title for an arXiv/DOI URL via Semantic Scholar. Returns
 * null (never throws) when the URL isn't recognised, the lookup fails, or the
 * network is unavailable, so callers can fall back to PDF-derived titles.
 */
export async function titleFromUrl(url: string, apiKey = ''): Promise<string | null> {
  const paperId = paperIdFromUrl(url)
  if (!paperId) return null
  try {
    // Not retried: this runs while a source is being added, and the PDF's own
    // title is a fine fallback, so waiting out a rate limit is not worth it.
    const response = await s2Fetch(`${S2_BASE}/paper/${encodeURIComponent(paperId)}?fields=title`, apiKey, 10_000, { delaysMs: [] })
    if (!response.ok) return null
    const data = await response.json() as { title?: string }
    return data.title?.trim() || null
  } catch { return null }
}

async function findByTitle(title: string, apiKey: string): Promise<string | null | { rateLimited: true }> {
  try {
    const response = await s2Fetch(`${S2_BASE}/paper/search?query=${encodeURIComponent(title)}&fields=title,paperId&limit=1`, apiKey, 15_000)
    if (response.status === 429) return { rateLimited: true }
    if (!response.ok) return null
    const data = await response.json() as { data?: Array<{ paperId?: string }> }
    return data.data?.[0]?.paperId ?? null
  } catch {
    return null
  }
}

export function titleKey(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Avoid treating a loose full-text search hit as the user's paper. */
function isTitleMatch(sourceTitle: string, candidateTitle: string): boolean {
  const source = titleKey(sourceTitle)
  const candidate = titleKey(candidateTitle)
  if (!source || !candidate) return false
  if (source === candidate) return true
  if (source.length < 16 || candidate.length < 16) return false
  const sourceTerms = new Set(source.split(' '))
  const candidateTerms = new Set(candidate.split(' '))
  const sharedTerms = [...sourceTerms].filter(term => candidateTerms.has(term)).length
  return sharedTerms / Math.max(sourceTerms.size, candidateTerms.size) >= 0.8
}

function openAlexWorksUrl(params: Record<string, string>): string {
  const url = new URL(`${OPENALEX_BASE}/works`)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  return url.toString()
}

async function findOpenAlexWork(source: { url: string | null; title: string | null }): Promise<OpenAlexWork | null> {
  // arXiv links carry no DOI, but every arXiv paper has a DataCite DOI that
  // OpenAlex indexes. Looking it up avoids a title search, which can pick a
  // different work with the same title (a later article or book chapter).
  const arxivId = paperIdFromUrl(source.url ?? '')?.match(/^arXiv:(.+)$/)?.[1]
  const doi = doiFromUrl(source.url ?? '') ?? (arxivId ? `10.48550/arXiv.${arxivId}` : null)
  if (doi) {
    const url = new URL(`${OPENALEX_BASE}/works/doi:${encodeURIComponent(doi)}`)
    url.searchParams.set('select', OPENALEX_FOCAL_FIELDS)
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) })
    if (response.ok) return await response.json() as OpenAlexWork
  }

  if (!source.title?.trim()) return null
  const response = await fetch(openAlexWorksUrl({
    search: source.title,
    per_page: '5',
    select: OPENALEX_FOCAL_FIELDS,
  }), { signal: AbortSignal.timeout(15_000) })
  if (!response.ok) return null
  const data = await response.json() as { results?: OpenAlexWork[] }
  return data.results?.find(work => isTitleMatch(source.title!, openAlexTitle(work))) ?? null
}

async function openAlexRelated(source: { url: string | null; title: string | null }): Promise<{ output: RelatedOutput; paperId: string } | null> {
  const paper = await findOpenAlexWork(source)
  const paperId = openAlexId(paper?.id)
  if (!paper || !paperId) return null

  const output = emptyOutput()
  const referenceIds = [...new Set((paper.referenced_works ?? []).map(openAlexId).filter((id): id is string => Boolean(id)))].slice(0, REFERENCE_LIMIT)
  const papersById = new Map<string, OpenAlexWork>()
  for (let start = 0; start < referenceIds.length; start += OPENALEX_ID_BATCH) {
    const batch = referenceIds.slice(start, start + OPENALEX_ID_BATCH)
    const response = await fetch(openAlexWorksUrl({
      filter: `openalex_id:${batch.join('|')}`,
      per_page: String(batch.length),
      select: OPENALEX_RELATED_FIELDS,
    }), { signal: AbortSignal.timeout(15_000) })
    if (!response.ok) continue
    const data = await response.json() as { results?: OpenAlexWork[] }
    for (const item of data.results ?? []) {
      const id = openAlexId(item.id)
      if (id) papersById.set(id, item)
    }
  }
  // Ordered by the focal paper's bibliography, not by response arrival.
  output.references = referenceIds.flatMap(id => {
    const referencedPaper = papersById.get(id)
    return referencedPaper && openAlexTitle(referencedPaper) ? [normalizeOpenAlex(referencedPaper, 'reference')] : []
  })

  const citationsResponse = await fetch(openAlexWorksUrl({
    filter: `cites:${paperId}`,
    per_page: String(CITATION_LIMIT),
    sort: 'cited_by_count:desc',
    select: OPENALEX_RELATED_FIELDS,
  }), { signal: AbortSignal.timeout(15_000) })
  if (citationsResponse.ok) {
    const data = await citationsResponse.json() as { results?: OpenAlexWork[] }
    output.citations = (data.results ?? [])
      .filter(citingPaper => Boolean(openAlexTitle(citingPaper)))
      .map(citingPaper => normalizeOpenAlex(citingPaper, 'citation'))
  }
  return { output, paperId }
}

async function semanticScholarRelated(paperId: string, apiKey: string): Promise<{ output: RelatedOutput } | null | { rateLimited: true }> {
  const output = emptyOutput()
  try {
    for (const relation of ['references', 'citations'] as const) {
      const wanted = relation === 'references' ? REFERENCE_LIMIT : CITATION_LIMIT
      const papers: S2Paper[] = []
      for (let offset = 0; offset < wanted; offset += S2_PAGE_SIZE) {
        const limit = Math.min(S2_PAGE_SIZE, wanted - offset)
        const response = await s2Fetch(`${S2_BASE}/paper/${encodeURIComponent(paperId)}/${relation}?fields=${encodeURIComponent(S2_FIELDS)}&offset=${offset}&limit=${limit}`, apiKey, 15_000)
        // Still limited after retrying. Stop here rather than cache a partial
        // result (say, references without citations) as if it were complete.
        if (response.status === 429) return { rateLimited: true }
        if (!response.ok) {
          // A DOI/arXiv URL can be syntactically valid without being present in S2.
          // Let the caller try a title match and then OpenAlex in that case.
          if (offset === 0) return null
          // A later page failing means the paper does exist here, so keep the
          // pages already collected rather than falling through to OpenAlex.
          break
        }
        const data = await response.json() as { data?: Array<{ citedPaper?: S2Paper; citingPaper?: S2Paper }> }
        papers.push(...(data.data ?? []).map(item => item.citedPaper ?? item.citingPaper).filter((paper): paper is S2Paper => Boolean(paper?.title)))
        if ((data.data?.length ?? 0) < limit) break
      }
      output[relation] = papers.map(paper => normalize(paper, relation === 'references' ? 'reference' : 'citation'))
    }
  } catch {
    return null
  }
  return { output }
}

function cacheRelated(db: Database, sourceId: string, output: RelatedOutput): void {
  const timestamp = new Date().toISOString()
  db.transaction(() => {
    db.prepare('DELETE FROM source_related WHERE source_id=?').run(sourceId)
    const insert = db.prepare('INSERT INTO source_related(source_id,s2_paper_id,title,authors,year,arxiv_url,pdf_url,relation,fetched_at) VALUES (?,?,?,?,?,?,?,?,?)')
    for (const paper of [...output.references, ...output.citations]) insert.run(sourceId, paper.s2_paper_id, paper.title, paper.authors, paper.year, paper.arxiv_url, paper.pdf_url, paper.relation, timestamp)
  })()
}

function cachedProvider(rows: Array<Record<string, unknown>>): RelatedProvider {
  return rows.some(row => String(row.s2_paper_id ?? '').startsWith('openalex:')) ? 'openalex' : 'semantic_scholar'
}

export async function relatedPapers(db: Database, projectId: string, sourceId: string, apiKey = '', refresh = false) {
  const source = db.prepare('SELECT url,title,original_location FROM sources WHERE id=? AND project_id=?').get(sourceId, projectId) as { url: string | null; title: string | null } | undefined
  if (!source) throw new PdfpalError('SOURCE_NOT_FOUND', 'Source not found', 3)
  const readCache = () => {
    const cached = db.prepare('SELECT * FROM source_related WHERE source_id=? ORDER BY relation,id').all(sourceId) as Array<Record<string, unknown>>
    return cached.length
      ? { references: cached.filter(row => row.relation === 'reference'), citations: cached.filter(row => row.relation === 'citation'), cached: true, provider: cachedProvider(cached) }
      : null
  }
  if (!refresh) {
    const cached = readCache()
    if (cached) return cached
  }
  // A failed refresh keeps showing the papers already found, with the error
  // alongside, instead of replacing them with an empty list.
  const failed = (error: string, paperId?: string | null) => {
    const cached = refresh ? readCache() : null
    return cached ? { ...cached, error } : { ...emptyOutput(), cached: false, ...(paperId !== undefined ? { paper_id: paperId } : {}), error }
  }
  let rateLimited = false
  try {
    const arxiv = sourceArxivIdentity(source)
    const sourcePaperId = arxiv ? `arXiv:${arxiv.workId}` : paperIdFromUrl(source.url ?? '')
    if (sourcePaperId) {
      const result = await semanticScholarRelated(sourcePaperId, apiKey)
      if (result && 'rateLimited' in result) rateLimited = true
      else if (result) {
        cacheRelated(db, sourceId, result.output)
        return { ...result.output, cached: false, paper_id: sourcePaperId, provider: 'semantic_scholar' as const }
      }
    }

    // When Semantic Scholar is rate limiting, a title search there would only
    // be limited too, so go straight to OpenAlex.
    const titleMatch = !rateLimited && source.title ? await findByTitle(source.title, apiKey) : null
    if (titleMatch && typeof titleMatch === 'object') rateLimited = true
    else if (titleMatch && titleMatch !== sourcePaperId) {
      const result = await semanticScholarRelated(titleMatch, apiKey)
      if (result && 'rateLimited' in result) rateLimited = true
      else if (result) {
        cacheRelated(db, sourceId, result.output)
        return { ...result.output, cached: false, paper_id: titleMatch, provider: 'semantic_scholar' as const }
      }
    }

    // A refresh while Semantic Scholar is busy keeps its saved results rather
    // than replacing them with OpenAlex's, which usually list fewer references.
    if (rateLimited && refresh && readCache()?.provider === 'semantic_scholar') return failed(RATE_LIMIT_REFRESH)

    const fallback = await openAlexRelated(source)
    if (fallback) {
      cacheRelated(db, sourceId, fallback.output)
      return { ...fallback.output, cached: false, paper_id: `openalex:${fallback.paperId}`, provider: 'openalex' as const }
    }
    return rateLimited ? failed(RATE_LIMIT_ERROR, sourcePaperId) : failed('Paper not found in Semantic Scholar or OpenAlex', null)
  } catch (error) {
    // Semantic Scholar errors are handled above, so an exception here means
    // OpenAlex (or the network) failed.
    return failed(rateLimited ? RATE_LIMIT_OPENALEX_DOWN : error instanceof Error ? error.message : String(error))
  }
}

/** A later paper that cites the one being read, with the sentences it cites it in. */
export interface CitingPaper {
  id: string | null; title: string; authors: string[]; year: number | null; arxiv: string | null; doi: string | null
  citations: number; influential: boolean; method: boolean; contexts: string[]
}
export interface CitedBy { title: string; authors: string[]; year: number | null; total: number; checked: number; papers: CitingPaper[] }
export type CitedByResult = { found: CitedBy } | { found: null; reason: 'missing' | 'busy' | 'offline' }

type S2Citing = S2Paper & { externalIds?: { ArXiv?: string; DOI?: string }; citationCount?: number }
type S2Citation = { citingPaper?: S2Citing; contexts?: string[] | null; intents?: string[] | null; isInfluential?: boolean }
type S2Focal = { paperId?: string; title?: string; year?: number; citationCount?: number; authors?: Array<{ name?: string }> }
const CITED_BY_PAGE = 1000, CITED_BY_REQUESTS = 6

/** Recent citation answers, so trying again after a rate limit continues instead of starting over. Exported for tests. */
export const citedByCache = new Map<string, { at: number; text: string }>()
const CACHE_ENTRIES = 16, CACHE_MS = 60 * 60_000

async function patientJson<T>(url: string, apiKey: string, until: number, signal?: AbortSignal): Promise<{ status: number; data: T | null }> {
  const cached = citedByCache.get(url)
  if (cached && Date.now() - cached.at < CACHE_MS) return { status: 200, data: JSON.parse(cached.text) as T }
  const response = await s2Fetch(url, apiKey, 60_000, { until, signal })
  if (!response.ok) { await response.body?.cancel(); return { status: response.status, data: null } }
  const text = await response.text(), data = JSON.parse(text) as T
  citedByCache.delete(url)
  citedByCache.set(url, { at: Date.now(), text })
  while (citedByCache.size > CACHE_ENTRIES) citedByCache.delete(citedByCache.keys().next().value!)
  return { status: 200, data }
}

/**
 * Papers that cite this one, with their citing sentences. Semantic Scholar lists the newest first and stops at 10,000, so a
 * widely cited paper is sampled across the years since it appeared instead of showing only this month's papers.
 */
export async function papersCiting(source: { url: string | null; title: string | null; firstPage: string }, apiKey = '', signal?: AbortSignal): Promise<CitedByResult> {
  const until = Date.now() + s2RateLimit.patientForMs
  const page = titleKey(source.firstPage), fields = 'title,year,citationCount,authors'
  // An identifier or search hit is only trusted if its title is this paper's: a first page can print another work's DOI.
  const isThisPaper = (title: string) => isTitleMatch(source.title ?? '', title) || (titleKey(title).length > 15 && page.includes(titleKey(title)))
  try {
    let focal: S2Focal | null = null, lookupFailed = false
    const linked = paperIdFromUrl(source.url ?? '')
    const arxiv = source.firstPage.match(/arXiv:(\d{4}\.\d{4,5})/i)?.[1], doi = source.firstPage.match(/\b10\.\d{4,9}\/[^\s"<>]+/)?.[0].replace(/[.,;)\]]+$/, '')
    for (const id of new Set([linked, arxiv && `arXiv:${arxiv}`, doi && `DOI:${doi}`])) {
      if (!id || focal) continue
      const { status, data } = await patientJson<S2Focal>(`${S2_BASE}/paper/${encodeURIComponent(id)}?fields=${fields}`, apiKey, until, signal)
      if (status === 429) return { found: null, reason: 'busy' }
      if (status !== 200 && status !== 404) lookupFailed = true
      if (data?.paperId && (id === linked || isThisPaper(data.title ?? ''))) focal = data
    }
    if (!focal && source.title) {
      const { status, data } = await patientJson<{ data?: S2Focal[] }>(`${S2_BASE}/paper/search?query=${encodeURIComponent(source.title)}&fields=${fields}&limit=5`, apiKey, until, signal)
      if (status === 429) return { found: null, reason: 'busy' }
      if (status !== 200 && status !== 404) lookupFailed = true
      focal = (data?.data ?? []).find(paper => paper.paperId && isThisPaper(paper.title ?? '')) ?? null
    }
    if (!focal?.paperId) return { found: null, reason: lookupFailed ? 'offline' : 'missing' }

    const total = focal.citationCount ?? 0, now = new Date().getFullYear(), from = Math.min(focal.year ?? now - 5, now)
    const span = Math.ceil((now - from + 1) / CITED_BY_REQUESTS)
    let windows: string[] = []
    if (total <= 2 * CITED_BY_PAGE) for (let offset = 0; offset === 0 || offset < total; offset += CITED_BY_PAGE) windows.push(`&offset=${offset}`)
    else {
      // Papers dated a year ahead are common, so the last window has no end.
      for (let year = from; year <= now; year += span) windows.push(`&publicationDateOrYear=${year}:${year + span > now ? '' : year + span - 1}`)
      // Every other window first, so running out of time still leaves papers from the whole period.
      windows = [...windows.filter((_, i) => i % 2 === 0), ...windows.filter((_, i) => i % 2)]
    }
    const seen = new Set<string>([titleKey(focal.title ?? '')]), papers: CitingPaper[] = []
    let checked = 0, answered = 0, busy = false
    for (const range of windows) {
      const { status, data } = await patientJson<{ data?: S2Citation[] | null }>(`${S2_BASE}/paper/${focal.paperId}/citations?fields=title,year,citationCount,authors,externalIds,contexts,intents,isInfluential&limit=${CITED_BY_PAGE}${range}`, apiKey, until, signal)
      if (status === 429) { busy = true; break }
      if (!data) continue
      answered++
      for (const { citingPaper: paper, contexts, intents, isInfluential } of data.data ?? []) {
        checked++
        const key = titleKey(paper?.title ?? '')
        if (!paper || !key || seen.has(key)) continue
        seen.add(key)
        papers.push({ id: paper.paperId ?? null, title: paper.title!.trim(), authors: (paper.authors ?? []).map(author => author.name ?? '').filter(Boolean), year: paper.year ?? null,
          arxiv: paper.externalIds?.ArXiv ?? null, doi: paper.externalIds?.DOI ?? null, citations: paper.citationCount ?? 0, influential: !!isInfluential,
          method: !!intents?.includes('methodology'), contexts: [...new Set((contexts ?? []).filter(text => typeof text === 'string' && text.trim().length > 20))] })
      }
    }
    if (!answered) return { found: null, reason: busy ? 'busy' : 'offline' }
    return { found: { title: focal.title ?? '', authors: (focal.authors ?? []).map(author => author.name ?? '').filter(Boolean), year: focal.year ?? null, total: Math.max(total, checked), checked, papers } }
  } catch (error) {
    if (signal?.aborted) throw error
    return { found: null, reason: 'offline' }
  }
}

/** Abstracts by Semantic Scholar paper ID. An extra: returns what it can and never throws, except when cancelled. */
export async function paperAbstracts(ids: string[], apiKey = '', signal?: AbortSignal): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  if (!ids.length) return found
  try {
    const response = await s2Fetch(`${S2_BASE}/paper/batch?fields=abstract`, apiKey, 30_000, { until: Date.now() + s2RateLimit.patientEveryMs * 8, signal, body: { ids } })
    if (response.ok) for (const paper of await response.json() as Array<{ paperId?: string; abstract?: string | null } | null>) if (paper?.paperId && paper.abstract) found.set(paper.paperId, paper.abstract)
  } catch (error) { if (signal?.aborted) throw error }
  return found
}
