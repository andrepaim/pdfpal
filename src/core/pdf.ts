import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { load } from 'cheerio'
import { arxivFromUrl } from './paper-identity.js'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { PdfpalError } from './types.js'

const HEADERS = { 'user-agent': 'Mozilla/5.0 pdfpal/2.0', accept: 'application/pdf,text/html;q=0.9,*/*;q=0.8' }

async function fetchBytes(url: string, timeoutMs = 45_000): Promise<{ response: Response; bytes: Buffer }> {
  try {
    const response = await fetch(url, { headers: HEADERS, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) })
    return { response, bytes: Buffer.from(await response.arrayBuffer()) }
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    if (timedOut) throw new PdfpalError('PDF_FETCH_TIMEOUT', `Timed out downloading the PDF from ${new URL(url).hostname}. Try again or use another open-access URL.`, 1)
    throw error
  }
}

export function rewritePdfUrl(input: string): string {
  const url = new URL(input)
  for (const key of [...url.searchParams.keys()]) if (key.startsWith('utm_') || ['ref', 'source', 'campaign'].includes(key)) url.searchParams.delete(key)
  const paper = arxivFromUrl(input)
  if (paper && (url.pathname.startsWith('/abs/') || url.pathname.startsWith('/html/') ||
    url.hostname === 'alphaxiv.org' || url.hostname === 'www.alphaxiv.org')) {
    return 'https://arxiv.org/pdf/' + paper.workId + (paper.version ? 'v' + paper.version : '')
  }
  let value = url.toString()
  value = value.replace(/^(https?:\/\/openreview\.net)\/forum\?id=([^&]+)/, '$1/pdf?id=$2')
  const acl = value.match(/^https?:\/\/aclanthology\.org\/([^/?#]+)\/?$/)
  if (acl) value = `https://aclanthology.org/${acl[1]}.pdf`
  const pmlr = value.match(/^(https?:\/\/proceedings\.mlr\.press\/v\d+)\/([a-z0-9]+)\.html/)
  if (pmlr) value = `${pmlr[1]}/${pmlr[2]}/${pmlr[2]}.pdf`
  // Drive's share/view pages (/file/d/<id>/view, open?id=<id>) are a JS-rendered
  // viewer with no scrapable PDF link in the static HTML. The uc?export=download
  // endpoint redirects straight to the raw file bytes instead.
  const driveId = value.match(/^https?:\/\/drive\.google\.com\/file\/d\/([^/?#]+)/)?.[1]
    ?? value.match(/^https?:\/\/drive\.google\.com\/open\?(?:[^#]*&)?id=([^&#]+)/)?.[1]
  if (driveId) value = `https://drive.google.com/uc?export=download&id=${driveId}`
  return value
}

export async function resolvePdf(input: string): Promise<{ bytes: Buffer; url: string }> {
  const requested = arxivFromUrl(input)
  function resolved(bytes: Buffer, url: string) {
    if (requested?.version) {
      const actual = arxivFromUrl(url)
      if (actual?.workId !== requested.workId || actual.version !== requested.version) {
        throw new PdfpalError('PAPER_VERSION_MISMATCH', 'The PDF destination does not confirm the requested arXiv version.', 4)
      }
    }
    return { bytes, url }
  }
  let url = rewritePdfUrl(input)
  let fetched: { response: Response; bytes: Buffer }
  try {
    fetched = await fetchBytes(url)
  } catch (error) {
    // arxiv.org occasionally throttles or stalls large downloads. Its export
    // host serves the same canonical PDF and is safe to use as a retry.
    if (error instanceof PdfpalError && error.code === 'PDF_FETCH_TIMEOUT' && new URL(url).hostname === 'arxiv.org') {
      url = url.replace('://arxiv.org/', '://export.arxiv.org/')
      fetched = await fetchBytes(url)
    } else throw error
  }
  let { response, bytes } = fetched
  if (!response.ok) throw new PdfpalError('PDF_FETCH_FAILED', `Failed to fetch PDF: HTTP ${response.status}`)
  if (bytes.subarray(0, 4).toString() === '%PDF') return resolved(bytes, response.url || url)
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('html')) throw new PdfpalError('NOT_A_PDF', 'The source did not return a PDF')
  const $ = load(bytes.toString('utf8'))
  const href = $('meta[name="citation_pdf_url"],meta[property="citation_pdf_url"]').attr('content')
    ?? $('a[href*=".pdf"]').first().attr('href')
  if (!href) throw new PdfpalError('PDF_LINK_NOT_FOUND', 'Could not find a PDF link on the page')
  url = new URL(href, response.url).toString()
  ;({ response, bytes } = await fetchBytes(rewritePdfUrl(url)))
  if (!response.ok) throw new PdfpalError('PDF_FETCH_FAILED', `Failed to fetch discovered PDF: HTTP ${response.status}`)
  if (bytes.subarray(0, 4).toString() !== '%PDF') throw new PdfpalError('NOT_A_PDF', 'Discovered link did not return a PDF')
  return resolved(bytes, response.url || url)
}

export type TitleCandidateLine = { text: string; fontSize: number }

/**
 * Largest-font line near the top of the page, used as a title fallback when
 * no PDF metadata title exists. Many papers (conference camera-readies in
 * particular) print a small-font copyright/permission notice above the
 * title, so picking the first substantive line often grabs that notice
 * instead — the title is reliably the biggest text near the top instead.
 */
export function titleFromLines(lines: TitleCandidateLine[]): string {
  const candidates = lines
    .slice(0, 40)
    .map(line => ({ text: line.text.replace(/\s+/g, ' ').trim(), fontSize: line.fontSize }))
    .filter(line => line.text.length > 3)
  if (!candidates.length) return ''
  return candidates.reduce((best, line) => (line.fontSize > best.fontSize ? line : best)).text.slice(0, 120)
}

export async function extractPdf(bytes: Buffer): Promise<{ text: string; pages: number; title: string }> {
  const document = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise
  const parts: string[] = []
  let firstPageLines: TitleCandidateLine[] = []
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
    const page = await document.getPage(pageNumber)
    const content = await page.getTextContent()
    // Reconstruct real lines from pdfjs's hasEOL markers before collapsing
    // whitespace, so the title heuristic below can still tell lines apart,
    // and track each line's largest font size (from the text transform's
    // scale) for picking the title out of same-page boilerplate.
    const lines: TitleCandidateLine[] = []
    let current = ''
    let fontSize = 0
    for (const item of content.items) {
      if (!('str' in item)) continue
      current += item.str
      // pdf.js emits blank spacer items (paragraph gaps) tagged with the
      // *next* line's font size — skip them so they don't inflate the
      // current line's measured size and cause false ties with the title.
      if (item.str.trim()) fontSize = Math.max(fontSize, Math.hypot(item.transform[2], item.transform[3]))
      if (item.hasEOL) { lines.push({ text: current, fontSize }); current = ''; fontSize = 0 }
    }
    if (current) lines.push({ text: current, fontSize })
    if (pageNumber === 1) firstPageLines = lines
    const text = lines.map(line => line.text).join(' ').replace(/\s+/g, ' ').trim()
    if (text) parts.push(`[Page ${pageNumber}]\n${text}`)
  }
  const metadata = await document.getMetadata().catch(() => null)
  let title = String((metadata?.info as Record<string, unknown> | undefined)?.Title ?? '').trim()
  if (/^(microsoft word|untitled)/i.test(title) || title.length > 200) title = ''
  if (!title) title = titleFromLines(firstPageLines)
  await document.destroy()
  return { text: parts.join('\n\n'), pages: document.numPages, title }
}

const ABSTRACT_HEADING = /\babstract\b[\s:.\-–—]*/i

// Camera-ready PDFs often prepend a journal header, arXiv watermark, or
// copyright notice before the title, so a plain prefix of the extracted text
// is frequently just boilerplate. The literal "Abstract" heading is a much
// more reliable landmark: skip straight to whatever follows it.
export function excerptFromText(text: string | null, maxLength = 280): string {
  const clean = (text ?? '').replace(/\[Page \d+\]\n?/g, ' ').replace(/\s+/g, ' ').trim()
  const heading = ABSTRACT_HEADING.exec(clean)
  const body = (heading ? clean.slice(heading.index + heading[0].length) : clean).trim()
  if (body.length <= maxLength) return body
  return `${body.slice(0, maxLength).replace(/\s+\S*$/, '')}…`
}

export function storePdf(bytes: Buffer, filesDir: string, sourceId: string): { localPath: string; hash: string } {
  fs.mkdirSync(filesDir, { recursive: true })
  const localPath = path.join(filesDir, `${sourceId}.pdf`)
  const temporary = `${localPath}.${process.pid}.tmp`
  fs.writeFileSync(temporary, bytes, { mode: 0o600 })
  fs.renameSync(temporary, localPath)
  return { localPath, hash: createHash('sha256').update(bytes).digest('hex') }
}
