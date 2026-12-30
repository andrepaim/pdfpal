import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeFeed, normalizeLibrary, normalizeSimilar } from '../../src/core/alphaxiv/normalize.js'
import { downloadPaper } from '../../src/core/arxiv-metadata.js'
import { AlphaError, call, capabilities, resource } from '../../src/core/alphaxiv/client.js'

test('cyclic folders terminate, incomplete folders fail and private IDs are omitted', () => {
  const a = {
    folder_id: '1',
    parent_id: '2',
    name: 'same',
    paper_count: 2,
    papers_truncated: true,
    papers: [{ type: 'private', universal_paper_id: '1706.03762' }, { universal_paper_id: '1706.03762' }],
  }
  const b = { ...a, folder_id: '2', parent_id: '1', papers: [] }
  const result = normalizeLibrary({ folders: [a, b] }, ['1'], true)
  assert.equal(result.folders.length, 2)
  assert.equal(result.omitted, 2)
  assert.deepEqual(result.papers, [])
  assert.throws(() => normalizeLibrary({ folders: [{ ...a, papers: undefined }] }, ['1']), AlphaError)
  assert.throws(() => normalizeFeed({}), AlphaError)
  assert.equal(normalizeFeed({ papers: [{ universal_paper_id: 'https://other.invalid/' }] }).papers[0]?.link, null)
})
test('topic parser retains the 16th item, rejects mismatched links and distinguishes malformed results', () => {
  const lines = Array.from({ length: 16 }, (_, i) => {
    const id = '2310.' + String(10000 + i)
    return (
      i +
      1 +
      '. [ID=' +
      id +
      '] **Title** (https://www.alphaxiv.org/abs/' +
      id +
      '). Published 2023-10-01\nDescription'
    )
  })
  const result = normalizeSimilar(lines.join('\n'))
  assert.equal(result.papers[15]?.rank, 16)
  assert.equal(normalizeSimilar(lines[0]!.replace('abs/2310', 'abs/2309')).omitted, 1)
  assert.throws(() => normalizeSimilar('Unknown format'), AlphaError)
  assert.deepEqual(normalizeSimilar('No results found.').papers, [])
})
test('public PDF downloads reject arbitrary IDs, excessive lengths and HTML', async () => {
  const signal = new AbortController().signal
  await assert.rejects(
    downloadPaper('../x', 1, signal, async () => {
      assert.fail()
    }),
    AlphaError,
  )
  await assert.rejects(
    downloadPaper(
      '1706.03762',
      1,
      signal,
      async () => new Response('x', { headers: { 'content-length': String(26 * 1024 * 1024) } }),
    ),
    /25 MiB/,
  )
  await assert.rejects(
    downloadPaper('1706.03762', 1, signal, async (_, init) => {
      assert.equal(init?.redirect, 'error')
      assert.equal(new Headers(init?.headers).get('authorization'), null)
      return new Response('<html>')
    }),
    /PDF/,
  )
})
test('production MCP checks tool schemas, rejects unauthorized methods and never retries quota errors', async (t) => {
  const orig = globalThis.fetch
  t.after(() => {
    globalThis.fetch = orig
  })
  let calls = 0
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), resource)
    assert.equal(init?.redirect, 'error')
    if (init?.method === 'GET') return new Response(null, { status: 405 })
    const { id, method } = JSON.parse(String(init?.body))
    const reply = (result: unknown) => Response.json({ jsonrpc: '2.0', id, result })
    if (method === 'initialize')
      return reply({
        protocolVersion: '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'fixture', version: '1' },
      })
    if (method === 'notifications/initialized') return new Response(null, { status: 202 })
    if (method === 'tools/list')
      return reply({
        tools: [
          {
            name: 'get_for_you_feed',
            inputSchema: { type: 'object', properties: { limit: { type: 'integer' } } },
          },
          {
            name: 'list_library',
            inputSchema: {
              type: 'object',
              properties: { include_papers: { type: 'boolean' } },
              required: ['new_arg'],
            },
          },
        ],
      })
    calls++
    return reply({ isError: true, content: [{ type: 'text', text: 'quota exhausted private text' }] })
  }
  const signal = AbortSignal.timeout(5000)
  assert.deepEqual(await capabilities('fixture', signal), { feed: true, saved: false, similar: false })
  assert.throws(() => call('fixture', 'delete_folder' as never, {}, signal), AlphaError)
  await assert.rejects(
    call('fixture', 'discover_papers', {}, signal),
    (e) => e instanceof AlphaError && e.code === 'QUOTA' && !e.message.includes('private'),
  )
  assert.equal(calls, 1)
})
