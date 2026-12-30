/** Revisions belong to the same work but may have different pagination. */
export interface ArxivIdentity {
  workId: string
  version: number | null
}

// Accept both serial lengths used by importers, and pre-2007 archive/YYMMNNN IDs.
const arxivId = /^(\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}|[a-z]+(?:-[a-z]+)*(?:\.[A-Z]{2})?\/\d{2}(?:0[1-9]|1[0-2])\d{3})(?:v([1-9]\d*))?$/

export function parseArxivId(value: string): ArxivIdentity | null {
  const match = arxivId.exec(value)
  if (!match) return null
  const version = match[2] ? Number(match[2]) : null
  if (version !== null && !Number.isSafeInteger(version)) return null
  return { workId: match[1]!, version }
}

export function arxivFromUrl(value: string): ArxivIdentity | null {
  const url = URL.parse(value)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return null
  let path: RegExpMatchArray | null
  switch (url.hostname) {
    case 'arxiv.org':
    case 'www.arxiv.org':
    case 'export.arxiv.org':
      path = url.pathname.match(/^\/(?:abs|html|pdf)\/(.+?)\/?$/)
      break
    case 'alphaxiv.org':
    case 'www.alphaxiv.org':
      path = url.pathname.match(/^\/(?:abs|pdf|overview)\/(.+?)\/?$/)
      break
    case 'pdfs.assets.alphaxiv.org':
      path = url.pathname.match(/^\/(.+\.pdf)$/)
      break
    default:
      return null
  }
  return path ? parseArxivId(path[1]!.replace(/\.pdf$/, '')) : null
}

/** Older imports could strip vN from the request. Only the resolved URL can confirm it. */
export function sourceArxivIdentity(source: { url: string | null; original_location?: string | null }): ArxivIdentity | null {
  const resolved = source.url && arxivFromUrl(source.url)
  if (resolved) return resolved
  const original = source.original_location && arxivFromUrl(source.original_location)
  return original ? { workId: original.workId, version: null } : null
}
