import { z } from 'zod'
import type { Folder, Paper } from '../../shared/alphaxiv.js'
import { parseArxivId } from '../paper-identity.js'
import { invalid } from './client.js'

const text = z.string().max(512)
const entry = z.object({
  universal_paper_id: text.optional(),
  title: z.string().optional(),
  publication_date: text.optional(),
  type: text.optional(),
})
const feed = z.object({ papers: z.array(entry).max(1000) })
const library = z.object({
  folders: z
    .array(
      z.object({
        folder_id: text.min(1),
        parent_id: text.nullable(),
        name: text,
        sharing_status: text.optional(),
        paper_count: z.int().nonnegative(),
        papers_truncated: z.boolean().optional(),
        papers: z.array(entry).max(1000).optional(),
      }),
    )
    .max(2000),
})
function paper(row: z.infer<typeof entry>, rank: number): Paper {
  const id = row.universal_paper_id ?? ''
  const identity = parseArxivId(id)
  const link = identity || /^[a-zA-Z0-9][\w.-]{0,159}$/.test(id) ? 'https://www.alphaxiv.org/abs/' + id : null
  return {
    rank,
    workId: identity?.workId ?? null,
    revision: identity?.version ?? null,
    title: row.title?.slice(0, 500) ?? '',
    date: row.publication_date?.slice(0, 10) ?? '',
    authors: [],
    preview: '',
    folders: [],
    link,
  }
}
export function normalizeFeed(data: unknown) {
  const result = feed.safeParse(data)
  if (!result.success) invalid()
  const visible = result.data.papers.filter((p) => !p.type || p.type === 'public')
  return { papers: visible.map((p, i) => paper(p, i + 1)), omitted: result.data.papers.length - visible.length }
}
export function normalizeLibrary(data: unknown, ids?: string[], children = false) {
  const result = library.safeParse(data)
  if (!result.success) invalid()
  const all = result.data.folders
  const selected = new Set(ids)
  if (ids?.some((id) => !all.some((f) => f.folder_id === id))) invalid()
  if (children) {
    let size
    do {
      size = selected.size
      for (const f of all) if (f.parent_id && selected.has(f.parent_id)) selected.add(f.folder_id)
    } while (size !== selected.size)
  }
  let omitted = 0
  const folders: Folder[] = [],
    unique = new Map<string, Paper>()
  for (const f of all) {
    if (ids && !selected.has(f.folder_id)) continue
    const rows = f.papers ?? []
    if (ids && (!f.papers || typeof f.papers_truncated !== 'boolean')) invalid()
    folders.push({
      id: f.folder_id,
      name: f.name,
      parent: f.parent_id,
      sharing: f.sharing_status ?? '',
      count: f.paper_count,
      returned: rows.length,
      truncated: !!f.papers_truncated || (!!ids && rows.length < f.paper_count),
    })
    if (!ids) continue
    for (const row of rows) {
      if (row.type !== 'public' || !row.universal_paper_id) {
        omitted++
        continue
      }
      const id = row.universal_paper_id
      const item = unique.get(id) ?? paper(row, unique.size + 1)
      item.folders.push(f.name)
      unique.set(id, item)
    }
  }
  return { folders, papers: [...unique.values()], omitted }
}
export function normalizeSimilar(data: unknown, seed?: string) {
  if (typeof data !== 'string') invalid()
  const matches = [...data.matchAll(/\[ID=([^\]\s]{1,160})\]/g)]
  if (!matches.length && !/^no (?:matching )?(?:papers|results)(?: found)?\.?$/i.test(data.trim())) invalid()
  const papers: Paper[] = [],
    seen = new Set([seed])
  let omitted = 0
  for (const [i, match] of matches.entries()) {
    const id = match[1]!
    const block = data.slice(match.index + match[0].length, matches[i + 1]?.index)
    const parsed = block.match(
      /^\s*\*\*(.+?)\*\*\s*\(https:\/\/www\.alphaxiv\.org\/abs\/([^\s)]+)\)\.?\s*(?:Published (\d{4}-\d\d-\d\d))?/,
    )
    if (!parsed || parsed[2] !== id) {
      omitted++
      continue
    }
    const item = paper({ universal_paper_id: id, title: parsed[1], publication_date: parsed[3] }, i + 1)
    if (seen.has(item.workId ?? id)) continue
    seen.add(item.workId ?? id)
    item.preview = block
      .slice(parsed[0].length)
      .trim()
      .replace(/\s*\d+\.$/, '')
      .slice(0, 600)
    papers.push(item)
  }
  return { papers, omitted }
}
