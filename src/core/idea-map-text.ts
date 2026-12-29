import { splitPages } from './retrieval.js'
import type { IdeaQuote } from '../shared/idea-map.js'

export interface Sentence { page: number; text: string }
export interface PaperText { sentences: Sentence[]; references: string; firstPage: string; truncated: boolean }

const REFERENCES_LIMIT = 45_000, BODY_LIMIT = 240_000
const QUOTE_LIMIT = 360
const YEARS = /\b(?:18|19|20)\d{2}[a-z]?\b/g

/** Letters and digits only, so line breaks, hyphenation, ligatures and accents do not hide a match. */
export const compact = (value: string) => value.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

// A heading is followed by an entry, not by the rest of a sentence.
const REFERENCES = /(?<!\p{L})(?:References|REFERENCES|Bibliography|BIBLIOGRAPHY|Works Cited|WORKS CITED|Literature Cited|Referências|REFERÊNCIAS|Referencias|REFERENCIAS|Références|RÉFÉRENCES|Bibliografia|BIBLIOGRAFIA|Bibliographie|BIBLIOGRAPHIE|Literaturverzeichnis)(?=[^\p{L}\p{N}]*(?:\d|\p{Lu}))/gu
/** The reference-list heading: of all places that say "References", the one followed by the most years. */
function referencesAt(text: string): number {
  let best = -1, most = 4
  for (const match of text.matchAll(REFERENCES)) {
    const years = text.slice(match.index, match.index + 4000).match(YEARS)?.length ?? 0
    if (years > most) { best = match.index; most = years }
  }
  return best
}

/** Splits a paper into numbered sentences with their pages, and its reference list. */
export function readPaper(text: string): PaperText {
  const at = referencesAt(text), body = at < 0 ? text : text.slice(0, at)
  const references = at < 0 ? '' : text.slice(at, at + REFERENCES_LIMIT)
  const sentences: Sentence[] = []
  let used = 0, truncated = false
  for (const { page, text: content } of splitPages(body)) {
    for (const part of content.replace(/\s+/g, ' ').split(/(?<!\bal\.)(?<!\b(?:cf|vs|Fig|Eq|Sec|e\.g|i\.e)\.)(?<=[.!?]["”’)]*)\s+(?=[\p{Lu}“"([•]|\d{1,2}(?:\.\d{1,2})*\.?\s+\p{Lu})/u)) {
      const sentence = part.replace(/^•\s*/, '').trim()
      if (!sentence) continue
      if (used + sentence.length > BODY_LIMIT) { truncated = true; break }
      used += sentence.length
      const last = sentences.at(-1)
      // Headings, initials and numbered items are too short to quote alone.
      if (last && last.page === page && last.text.length < 40) last.text += ` ${sentence}`
      else sentences.push({ page, text: sentence })
    }
    if (truncated) break
  }
  return { sentences, references, firstPage: splitPages(text)[0]?.text.slice(0, 6000) ?? '', truncated }
}

const numbersIn = (sentence: string) => new Set([...sentence.matchAll(/\[([\d,;\s–-]+)\]/g)].flatMap(match => match[1]!.split(/[,;]/).flatMap(part => {
  const [from, to] = part.split(/[–-]/).map(value => Number(value.trim()))
  if (!from) return []
  return to && to > from && to - from < 50 ? Array.from({ length: to - from + 1 }, (_, i) => from + i) : [from]
})))

/** Whether a sentence contains a citation as printed, such as "[12]" (also inside "[3, 10–14]") or "Tay et al., 2022". */
export function citesWork(sentence: string, cite: string, authors: string, year: number | null): boolean {
  const number = /^\W*(\d{1,3})\W*$/.exec(cite)?.[1]
  if (number) return numbersIn(sentence).has(Number(number)) || new RegExp(`[\\p{L}.,)]${number}(?!\\d)`, 'u').test(sentence)
  return authorAndYear(sentence, authors, year, 120)
}

/** The bracketed number that every citing sentence shares, which must be the paper they all cite. */
export function sharedNumber(sentences: string[]): number | null {
  const sets = sentences.map(numbersIn).filter(set => set.size)
  if (sets.length < 2) return null
  const shared = [...sets[0]!].filter(number => sets.every(set => set.has(number)))
  return shared.length === 1 ? shared[0]! : null
}
export const citesNumber = (sentence: string, number: number | null) => number !== null && numbersIn(sentence).has(number)

/** "Tay et al." and "Yi Tay, Vinh Tran" both give "Tay". */
export function surname(authors: string): string {
  const first = authors.replace(/\bet al\b.*$/i, '').split(/,|;|&|\band\b/)[0]!.trim()
  return first.split(/\s+/).at(-1) ?? ''
}

/** Whether the paper's own reference list (or, without one, its text) contains this work. */
export function inReferences(paper: PaperText, title: string, authors: string, year: number | null): boolean {
  const list = paper.references || paper.sentences.map(sentence => sentence.text).join(' ')
  const wanted = compact(title).slice(0, 60)
  if (wanted.length > 7 && compact(list).includes(wanted)) return true
  // Some lists leave out titles; the first author and year next to each other still identify an entry.
  return !!year && authorAndYear(list, authors, year, 400)
}

/** Stop at the first year after a whole surname so the next reference cannot supply the date. */
function authorAndYear(text: string, authors: string, year: number | null, distance: number) {
  const name = namePattern([], authors)
  if (!name) return false
  for (const match of text.matchAll(new RegExp(name.source, 'giu'))) {
    if (!year) return true
    const after = text.slice(match.index + match[0].length, match.index + distance)
    if (after.match(YEARS)?.[0]?.slice(0, 4) === String(year)) return true
  }
  return false
}

/** Stored text made readable: line-break hyphens joined, and long sentences cut around the part that matters. */
export function quote(text: string, around = '', page?: number): IdeaQuote {
  const clean = text.replace(/\s+/g, ' ').replace(/(\p{Ll})- (?!and\b|or\b|to\b)(?=\p{Ll})/gu, '$1').trim()
  let shown = clean
  if (clean.length > QUOTE_LIMIT) {
    const at = around ? Math.max(0, clean.indexOf(around)) : 0
    let start = Math.max(0, Math.min(at - QUOTE_LIMIT / 2, clean.length - QUOTE_LIMIT)), end = start + QUOTE_LIMIT
    const firstSpace = clean.indexOf(' ', start), lastSpace = clean.lastIndexOf(' ', end)
    if (start && firstSpace >= start && firstSpace < at) start = firstSpace + 1
    if (end < clean.length && lastSpace > at + around.length) end = lastSpace
    shown = `${start ? '…' : ''}${clean.slice(start, end).trim()}${end < clean.length ? '…' : ''}`
  }
  return page ? { text: shown, page } : { text: shown }
}

/** Matches the names other papers use for this one, but not a follow-up's name such as "DSI-QG" for "DSI". */
export function namePattern(names: string[], authors: string): RegExp | null {
  const words = [...names, surname(authors)].map(name => name.trim()).filter(name => compact(name).length > 1)
  if (!words.length) return null
  const alternatives = words.map(name => name.split(/[\s-]+/).filter(Boolean).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s-]*'))
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives.join('|')})(?![\\p{L}\\p{N}]|[-+](?!based|style|like|type)[\\p{L}\\p{N}+])`, 'iu')
}
