import { setTimeout as delay } from 'node:timers/promises'
import { load } from 'cheerio'
import { arxivFromUrl, parseArxivId } from './paper-identity.js'
import { AlphaError } from './alphaxiv/client.js'

let pending = Promise.resolve(),
  earliest = 0
const failure = () => new AlphaError('ARXIV', 'Could not verify this public paper on arXiv. Try again later.')
async function bytes(response: Response, limit: number) {
  if (!response.ok || !response.body) throw failure()
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    if (Number(response.headers.get('content-length')) > limit) size = limit + 1
    while (size <= limit) {
      const { done, value } = await reader.read()
      if (done) return Buffer.concat(chunks)
      size += value.length
      chunks.push(value)
    }
    throw new AlphaError('TOO_LARGE', 'This file exceeds the download limit. PDFs must be at most 25 MiB.')
  } finally {
    await reader.cancel().catch(() => {})
  }
}
export async function arxivMetadata(ids: string[], signal: AbortSignal, request = fetch) {
  if (!ids.length || ids.length > 50 || !ids.every(parseArxivId)) throw failure()
  const task = pending.then(async () => {
    await delay(Math.max(0, earliest - Date.now()), undefined, { signal })
    earliest = Date.now() + 3100
    const query = new URLSearchParams({ id_list: ids.join(','), max_results: String(ids.length) })
    const response = await request('https://export.arxiv.org/api/query?' + query, {
      redirect: 'error',
      headers: { 'User-Agent': 'PDFPal/2 (https://github.com/andrepaim/pdfpal)' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    })
    const $ = load(await bytes(response, 4 * 1024 * 1024), { xml: true })
    if (!$('feed').length) throw failure()
    const clean = (s: string) => s.trim().replace(/\s+/g, ' ')
    return $('entry')
      .toArray()
      .flatMap((node) => {
        const e = $(node),
          id = arxivFromUrl(e.children('id').text().trim())
        const title = clean(e.children('title').text())
        if (!id?.version || !title || title === 'Error') return []
        return [
          {
            workId: id.workId,
            revision: id.version,
            title: title.slice(0, 500),
            date: e.children('published').text().slice(0, 10),
            authors: e
              .find('author name')
              .toArray()
              .slice(0, 30)
              .map((a) => clean($(a).text()).slice(0, 150)),
            preview: clean(e.children('summary').text()).slice(0, 600),
          },
        ]
      })
  })
  pending = task.then(
    () => {},
    () => {},
  )
  return task
}
export async function downloadPaper(workId: string, revision: number, signal: AbortSignal, request = fetch) {
  const id = workId + 'v' + revision
  if (parseArxivId(id)?.workId !== workId) throw failure()
  const url = 'https://arxiv.org/pdf/' + id
  const response = await request(url, {
    redirect: 'error',
    headers: { accept: 'application/pdf' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
  })
  const pdf = await bytes(response, 25 * 1024 * 1024)
  if (pdf.subarray(0, 5).toString() !== '%PDF-') throw new AlphaError('NOT_PDF', 'arXiv did not return a PDF.')
  return { filename: id + '.pdf', verifiedUrl: url, bytes: pdf }
}
