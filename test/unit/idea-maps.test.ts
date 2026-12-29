import test from 'node:test'
import assert from 'node:assert/strict'
import { citesWork, inReferences, namePattern, quote, readPaper, sharedNumber, surname } from '../../src/core/idea-map-text.js'
import { checkNext, checkOrigins, rankCandidates } from '../../src/core/idea-maps.js'
import { citedByCache, papersCiting, s2RateLimit, type CitingPaper } from '../../src/core/research.js'

Object.assign(s2RateLimit, { retryDelaysMs: [1], keyedIntervalMs: 1, patientEveryMs: 1, patientForMs: 200 })

const TEXT = `[Page 1]
Learned Tables. We build on autoencoders (Kingma et al., 2013) and replace their continuous codes with a table. Following Smith et al. 2010, codes are copied. The References to older tables are many and varied here.

[Page 2]
2 Related Work Our method extends earlier tables [3, 10–12] in one way. • We show that it works on images of many kinds.

[Page 9]
References
Diederik Kingma, Max Welling. Auto-encoding variational Bayes. 2013. Jo Smith. Copying things around. 2010. A. Other. Third work, 2011. B. Other. Fourth work, 2012. C. Other. Fifth work, 2014.`
const citing = (title: string, contexts: string[], extra: Partial<CitingPaper> = {}): CitingPaper =>
  ({ id: title, title, authors: ['Ada Neural'], year: 2020, arxiv: null, doi: null, citations: 0, influential: false, method: false, contexts, ...extra })

test('a paper is split into sentences with their pages, apart from its reference list', () => {
  const paper = readPaper(TEXT)
  assert.ok(paper.references.startsWith('References Diederik') || paper.references.startsWith('References\nDiederik'))
  // "et al." does not end a sentence, a mention of the word "References" is not the list, and a bullet starts a new sentence.
  assert.ok(paper.sentences.some(({ page, text }) => page === 1 && text.endsWith('Following Smith et al. 2010, codes are copied.')))
  assert.deepEqual(paper.sentences.at(-1), { page: 2, text: 'We show that it works on images of many kinds.' })
  assert.equal(paper.truncated, false)
  assert.equal(readPaper(`[Page 1]\n${'A sentence that is long enough to stand alone in a paper. '.repeat(6000)}`).truncated, true)
})

test('citations, authors and names are recognised as papers print them', () => {
  assert.equal(citesWork('Tables [3, 10–12] were used.', '[11]', 'X', 2011), true)
  assert.equal(citesWork('Tables from 2011 were used.', '[11]', 'X', 2011), false)
  assert.equal(citesWork('As Kingma and Welling (2013) say', 'Kingma et al., 2013', 'Kingma et al.', 2013), true)
  assert.equal(citesWork('As others say', 'Kingma et al., 2013', 'Kingma et al.', 2013), false)
  assert.equal(surname('Yi Tay, Vinh Tran'), 'Tay'); assert.equal(surname('Tay et al.'), 'Tay')
  assert.equal(sharedNumber(['as in [3, 7]', 'follows [7]', 'no number']), 7)
  assert.equal(sharedNumber(['only [7]']), null)
  const names = namePattern(['DSI', 'Learned Table (LT)'], 'Yi Tay')!
  for (const text of ['unlike DSI, we', 'DSI-based search', 'Tay et al. show', 'a learned table (LT)']) assert.ok(names.test(text), text)
  // A follow-up has its own name.
  for (const text of ['unlike DSI-QG, we', 'DSI++ adds', 'Taylor says']) assert.equal(names.test(text), false, text)
  assert.equal(namePattern([], ''), null)
})

test('works must be in the reference list, by title or by first author and year', () => {
  const paper = readPaper(TEXT)
  assert.equal(inReferences(paper, 'Auto-Encoding Variational Bayes', 'Kingma et al.', 2013), true)
  assert.equal(inReferences(paper, 'A title the list leaves out', 'Smith', 2010), true)
  assert.equal(inReferences(paper, 'Attention is all you need', 'Vaswani et al.', 2017), false)
})

test('quotes join line-break hyphens and are cut around the citation', () => {
  assert.equal(quote('A differen- tiable index, pre- and post-training').text, 'A differentiable index, pre- and post-training')
  const long = `${'start words '.repeat(60)}CITE here ${'end words '.repeat(60)}`
  const cut = quote(long, 'CITE', 4)
  assert.ok(cut.text.includes('CITE here') && cut.text.startsWith('…') && cut.text.endsWith('…') && cut.text.length < 370); assert.equal(cut.page, 4)
})

test('origins that are not in the paper are dropped and uncited ones are marked weak', () => {
  const paper = readPaper(TEXT), at = (part: string) => paper.sentences.findIndex(sentence => sentence.text.includes(part))
  const origin = (title: string, authors: string, year: number, cite: string, refs: number[]) => ({ title, authors, year, idea: 'x', relation: 'adapts' as const, how: 'y', cite, refs })
  const [idea] = checkOrigins({ names: [], ideas: [{ name: 'Tables', here: 'Uses a table.', hereRefs: [at('Kingma'), 999], origins: [
    origin('Auto-encoding variational Bayes', 'Kingma et al.', 2013, 'Kingma et al., 2013', [at('We show'), at('Kingma')]),
    origin('Attention is all you need', 'Vaswani et al.', 2017, 'Vaswani et al., 2017', [0]),
    origin('Copying things around', 'Smith', 2010, 'Smith, 2010', [at('We show')]),
    origin('Third work', 'Other', 2011, '[3]', [999]),
  ] }] }, paper)
  assert.deepEqual(idea!.origins.map(({ title, weak }) => [title, weak]), [['Copying things around', 'unnamed'], ['Auto-encoding variational Bayes', null]])
  // The citing sentence leads even when the assistant listed it second.
  assert.match(idea!.origins[1]!.quotes[0]!.text, /Kingma/); assert.equal(idea!.origins[1]!.quotes[0]!.page, 1)
  assert.equal(idea!.quotes.length, 1); assert.equal(idea!.here, 'Uses a table')
})

test('later papers that say what they changed rank above ones that are only widely cited', () => {
  const names = namePattern(['DSI'], 'Yi Tay')
  const ranked = rankCandidates([
    citing('Popular survey of everything', ['Many models exist [4].'], { citations: 30 }),
    citing('Extending indexes', ['Some indexes exist [4].', 'In this paper we extend DSI to new documents.']),
    citing('Older than the paper', ['We extend DSI.'], { year: 2001 }), citing('No sentence', []),
    citing('Held paper', ['Models exist [4].']),
  ], 2019, names, paper => paper.title === 'Held paper')
  assert.deepEqual(ranked.map(({ label }) => label), ['Held0', 'Extending1', 'Popular2'])
  assert.match(ranked[1]!.sentences[0]!, /extend DSI/)
})

test('a later paper keeps only its own citing sentence, and doubtful links are weak', () => {
  const names = namePattern(['DSI'], 'Yi Tay')
  const candidates = rankCandidates([citing('Clear paper', ['We extend DSI to images.']), citing('Unnamed paper', ['We extend prior work to sound.']), citing('Borrowed paper', ['We use DSI as it is.'])], 2019, names, () => false)
  const label = (title: string) => candidates.find(({ paper }) => paper.title === title)!.label
  const item = (paper: string, ref: string, strength = 'clear') => ({ paper, name: 'n', change: 'c', relation: 'extends' as const, how: 'h', ref, strength })
  const [first, second] = checkNext({ ideas: [{ idea: 0, next: [item(label('Clear paper'), `[${label('Clear paper')}-a]`), item(label('Unnamed paper'), `${label('Unnamed paper')}-a`),
    item(label('Borrowed paper'), `${label('Clear paper')}-a`), item('Invented9', 'Invented9-a')] }, { idea: 1, next: [item(label('Clear paper'), `${label('Clear paper')}-a`)] }, { idea: 7, next: [item(label('Clear paper'), 'x')] }] }, candidates, 2, names)
  assert.deepEqual(first!.map(({ title, weak, quotes }) => [title, weak, quotes[0]!.text]), [
    ['Clear paper', null, 'We extend DSI to images.'], ['Unnamed paper', 'unnamed', 'We extend prior work to sound.'], ['Borrowed paper', 'mention', 'We use DSI as it is.']])
  assert.deepEqual(second, [])
})

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
async function withFetch<T>(answer: (url: URL) => Response, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request) => answer(new URL(String(input)))) as typeof fetch
  citedByCache.clear()
  try { return await run() } finally { globalThis.fetch = original; citedByCache.clear() }
}
const paperRow = (title: string) => ({ citingPaper: { paperId: title, title, year: 2020, citationCount: 3, authors: [{ name: 'Ada' }], externalIds: { ArXiv: '2001.00001' } }, contexts: ['A long enough citing sentence.', 'A long enough citing sentence.', 'x'], intents: ['methodology'], isInfluential: true })

test('citing papers of a widely cited paper are sampled across the years and remembered between tries', async () => {
  const ranges: string[] = []; let refuse = 1, limited = false
  await withFetch(url => {
    if (refuse-- > 0) return json({}, 429)
    if (!url.pathname.endsWith('/citations')) return json({ paperId: 'focal', title: 'Known Paper', year: 2017, citationCount: 50_000, authors: [{ name: 'Ada' }] })
    if (limited) return json({}, 429)
    ranges.push(url.searchParams.get('publicationDateOrYear')!); if (ranges.length === 2) limited = true
    return json({ data: [paperRow(`Paper ${ranges.length}`), paperRow('Known Paper'), { citingPaper: null }] })
  }, async () => {
    const source = { url: 'https://arxiv.org/abs/1711.00937', title: 'Known Paper', firstPage: '' }
    const partial = await papersCiting(source)
    // Out of time after two of the periods: what was found is used and counted honestly.
    assert.ok(partial.found); assert.equal(partial.found.papers.length, 2); assert.equal(partial.found.total, 50_000); assert.equal(partial.found.checked, 6)
    assert.deepEqual(partial.found.papers[0]!.contexts, ['A long enough citing sentence.'])
    limited = false
    const whole = await papersCiting(source)
    assert.equal(new Set(ranges).size, ranges.length)
    assert.ok(ranges.some(range => range.startsWith('2017:')) && ranges.some(range => range.endsWith(':')))
    assert.ok(whole.found!.papers.length > 2)
  })
})

test('an identifier printed on the first page is used only when it belongs to this paper', async () => {
  const asked: string[] = []
  const answer = (title: string) => (url: URL) => { asked.push(decodeURIComponent(url.pathname)); return url.pathname.endsWith('/search') ? json({ data: [{ paperId: 'other', title: 'Something else entirely' }] }) : url.pathname.endsWith('/citations') ? json({ data: null }) : json({ paperId: 'p', title, citationCount: 0 }) }
  const source = { url: null, title: 'upload.pdf', firstPage: 'Technofascism and the new order of things\nhttps://doi.org/10.1007/s00146-026-1. Received' }
  const mine = await withFetch(answer('Technofascism and the new order of things'), () => papersCiting(source))
  assert.ok(mine.found); assert.ok(asked[0]!.endsWith('DOI:10.1007/s00146-026-1'))
  assert.deepEqual(await withFetch(answer('A cited work about quite another topic'), () => papersCiting(source)), { found: null, reason: 'missing' })
})

test('a busy, unreachable or cancelled lookup is told apart', async () => {
  const source = { url: 'https://arxiv.org/abs/1711.00937', title: 'Known Paper', firstPage: '' }
  assert.deepEqual(await withFetch(() => json({}, 429), () => papersCiting(source)), { found: null, reason: 'busy' })
  assert.deepEqual(await withFetch(() => { throw new Error('offline') }, () => papersCiting(source)), { found: null, reason: 'offline' })
  const controller = new AbortController(); controller.abort(new Error('Cancelled'))
  await assert.rejects(withFetch(() => json({}, 429), () => papersCiting(source, '', controller.signal)), /Cancelled/)
})

test('a temporary catalog failure is not a missing paper', async () => {
  const source = { url: null, title: 'Learned Table Codes', firstPage: '' }
  assert.deepEqual(await withFetch(() => json({}, 503), () => papersCiting(source)), { found: null, reason: 'offline' })
})

test('a quote stays bounded even when the PDF has no word breaks', () => {
  const text = quote('a'.repeat(800) + 'CITE' + 'b'.repeat(800), 'CITE').text
  assert.ok(text.includes('CITE') && text.length <= 362)
})

test('an origin cannot borrow a different reference’s publication year or citation', () => {
  const paper = readPaper(TEXT)
  assert.equal(inReferences(paper, 'Invented', 'Kingma et al.', 2010), false)
  assert.equal(citesWork('Following Smith et al., 2010, codes are copied.', 'Smith et al., 2010', 'Kingma et al.', 2013), false)
  assert.equal(citesWork('Taylor (2020) introduced this idea.', 'Tay (2020)', 'Tay', 2020), false)
})
