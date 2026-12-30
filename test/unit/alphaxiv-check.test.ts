import assert from 'node:assert/strict'
import test from 'node:test'
import { checkAlphaXiv, checkPublic } from '../../scripts/alphaxiv-check.mjs'

const sentinel = 'private-fixture-value'
const endpoint = 'https://api.alphaxiv.org/mcp/v1'

function fixture(options: { changed?: boolean; error?: boolean; library?: 'empty' | 'missing-papers' | 'public' } = {}) {
  const calls: Array<{ name: string; arguments: Record<string, unknown> }> = []
  const requests: string[] = []
  const request = async (url: URL, init: RequestInit) => {
    assert.equal(String(url), endpoint)
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + sentinel)
    if (init.method === 'GET') return new Response(null, { status: 405 })
    const { method, id, params } = JSON.parse(String(init.body))
    requests.push(method)
    const reply = (result: unknown) => new Response('event: message\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n\n',
      { headers: { 'content-type': 'text/event-stream' } })
    if (method === 'initialize') return reply({
      protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: sentinel, version: '1' },
    })
    if (method === 'notifications/initialized') return new Response(null, { status: 202 })
    if (method === 'tools/list') {
      if (!params?.cursor) return reply({ tools: [
        { name: 'delete_folder', inputSchema: { type: 'object' } },
        { name: 'get_for_you_feed', inputSchema: { type: 'object', properties: { limit: { type: 'integer' } } } },
      ], nextCursor: sentinel })
      assert.equal(params.cursor, sentinel)
      return reply({ tools: [
        { name: 'list_library', inputSchema: { type: 'object', properties: { include_papers: { type: 'boolean' }, paper_ids_or_urls: { type: 'array' } },
          required: options.changed ? [sentinel] : [] } },
        { name: 'discover_papers', inputSchema: { type: 'object', properties: { keywords: { type: 'array' },
          question: { type: 'string' }, difficulty: { type: 'number' }, prioritize: { type: 'string' },
          published_after: { type: 'string' }, published_before: { type: 'string' } }, required: ['keywords', 'question', 'difficulty'] } },
      ] })
    }
    assert.equal(method, 'tools/call')
    calls.push(params)
    if (options.error) return reply({ isError: true, content: [{ type: 'text', text: sentinel }] })
    const jsonText = (value: unknown) => reply({ content: [{ type: 'text', text: JSON.stringify(value) }] })
    if (params.name === 'get_for_you_feed') return jsonText({
      papers: [1, 2, 3].map(n => ({ universal_paper_id: sentinel + n })),
    })
    if (params.name === 'list_library') {
      // Synthetic values with the JSON-text envelope observed in the account check.
      const folders = [1, 2, 3, 4].map(n => ({
        folder_id: sentinel + n, parent_id: null, name: sentinel, type: sentinel, sharing_status: sentinel, paper_count: 0,
        ...(params.arguments.include_papers && options.library !== 'missing-papers' ? { papers: [], papers_truncated: false } : {}),
      }))
      if (options.library === 'public') {
        const paper = { universal_paper_id: '1706.03762', title: sentinel, type: 'public', publication_date: '2017-06-12' }
        return jsonText({ folders: [...folders, { ...folders[0], folder_id: sentinel + 5, paper_count: 1,
          sharing_status: 'not_shared', ...(params.arguments.include_papers ? { papers: [paper] } : {}) }] })
      }
      if (options.library) return jsonText({ folders })
      // Alternate structured output, truncation and overlapping memberships are synthetic.
      const populated = [2, 3].map(n => ({ ...folders[n], paper_count: n === 2 ? 51 : 1, [sentinel]: true,
        ...(params.arguments.include_papers ? { papers: [{ id: sentinel, title: sentinel }], papers_truncated: n === 2 } : {}) }))
      return reply({ content: [], structuredContent: { folders: [folders[0], folders[1], ...populated] } })
    }
    const text = Array.from({ length: 16 }, (_, i) => {
      const id = '2401.' + String(i + 1).padStart(5, '0')
      return `${i + 1}. [ID=${id}] **${sentinel}** (https://www.alphaxiv.org/abs/${id}). Published 2024-01-01\n${sentinel}`
    }).join('\n\n')
    return reply({ content: [{ type: 'text', text }] })
  }
  return { calls, requests, request }
}

test('AX-01 negotiates over SSE, follows tool pages and performs only three read-only samples', async () => {
  const f = fixture()
  const report = await checkAlphaXiv({ key: sentinel, request: f.request })
  assert.deepEqual(f.requests.slice(0, 4), ['initialize', 'notifications/initialized', 'tools/list', 'tools/list'])
  assert.equal(report.status, 'sampled')
  assert.equal(report.toolCount, 4)
  assert.deepEqual(f.calls.map(c => [c.name, c.arguments]), [
    ['get_for_you_feed', { limit: 3 }], ['list_library', {}], ['list_library', { include_papers: true }],
  ])
  assert.equal(report.samples.feed.format, 'json-text')
  assert.equal(report.samples.bookmarks.format, 'structured')
  assert.equal(report.samples.bookmarks.returnedEntries, 2)
  assert.equal(report.samples.bookmarks.paperShape.fields.title, 'string')
  assert.equal(report.samples.bookmarks.truncatedFolders, 1)
  assert.equal(report.samples.bookmarks.repeatedIds, 1)
  assert.equal(report.samples.bookmarks.shape.fields.folders.first.fields.papers_truncated, 'boolean')
  assert.ok(!JSON.stringify(report).includes(sentinel))
})

test('AX-01 account sample has JSON text, four folders and no bookmark rows', async () => {
  const { request } = fixture({ library: 'empty' })
  const report = await checkAlphaXiv({ key: sentinel, request })
  assert.equal(report.status, 'sampled')
  assert.equal(report.protocol, '2025-11-25')
  assert.equal(report.similarityNameDetected, false)
  assert.equal(report.schemas.list_library.parameters.paper_ids_or_urls, 'array')
  assert.deepEqual(report.schemas.discover_papers.required, ['keywords', 'question', 'difficulty'])
  assert.equal(report.samples.feed.shape.fields.papers.count, 3)
  for (const sample of [report.samples.folders, report.samples.bookmarks]) {
    assert.equal(sample.format, 'json-text')
    assert.equal(sample.shape.fields.folders.count, 4)
    assert.equal(sample.shape.fields.folders.first.fields.parent_id, 'null')
  }
  assert.equal(report.samples.bookmarks.returnedEntries, 0)
  assert.equal(report.samples.bookmarks.paperShape, null)
  assert.ok(!JSON.stringify(report).includes(sentinel))
})

test('missing paper arrays are a contract change, not evidence of an empty library', async () => {
  const { request } = fixture({ library: 'missing-papers' })
  const report = await checkAlphaXiv({ key: sentinel, request })
  assert.equal(report.status, 'partial')
  assert.equal(report.samples.bookmarks.status, 'unexpected-bookmarks')
  assert.equal(report.samples.bookmarks.returnedEntries, undefined)
})

test('public bookmarks have an unversioned ID and topic results pair each ID with its link', async () => {
  const { request } = fixture({ library: 'public' })
  const report = await checkAlphaXiv({ key: sentinel, request, discover: true })
  assert.equal(report.status, 'sampled')
  assert.equal(report.samples.bookmarks.format, 'json-text')
  assert.equal(report.samples.bookmarks.publicEntries, 1)
  assert.deepEqual(report.samples.bookmarks.paperShape.fields, {
    type: 'string', universal_paper_id: 'string', title: 'string', publication_date: 'string',
  })
  assert.deepEqual(report.samples.topic, {
    status: 'received', format: 'text', idMarkers: 16, distinctIds: 16, linksMatchOrder: true,
  })
  assert.doesNotMatch(JSON.stringify(report), /private-fixture-value|1706\.03762|2401\.00001/)
})

test('topic search requires opt-in and unknown required fields disable only their tool', async () => {
  const f = fixture({ changed: true })
  const report = await checkAlphaXiv({ key: sentinel, request: f.request, discover: true })
  assert.deepEqual(f.calls.map(c => c.name), ['get_for_you_feed', 'discover_papers'])
  assert.equal(report.status, 'partial')
  assert.equal(report.samples.folders.status, 'skipped-schema')
  assert.equal(report.samples.topic.idMarkers, 16)
  assert.ok(!JSON.stringify(report).includes(sentinel))
})

test('no credentials or server text escape from HTTP or tool failures', async () => {
  const f = fixture({ error: true })
  const report = await checkAlphaXiv({ key: sentinel, request: f.request })
  assert.equal(report.samples.feed.status, 'tool-error')
  assert.ok(!JSON.stringify(report).includes(sentinel))
  const denied = await checkAlphaXiv({ key: sentinel, request: async () => new Response(sentinel, { status: 401 }) })
  assert.equal(denied.status, 'authorization-required')
  assert.ok(!JSON.stringify(denied).includes(sentinel))
})

test('public check distinguishes missing capabilities from a matching issuer', async () => {
  const issuer = 'https://api.alphaxiv.org/auth'
  const report = await checkPublic(async () => Response.json({ resource: endpoint, issuer, authorization_servers: [issuer] }))
  assert.equal(report.issuerMatches, true)
  assert.equal(report.registrationAdvertised, false)
})
