import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { bindAlpha, AlphaAuth } from '../../src/core/alphaxiv/auth.js'
import { buildServer } from '../../src/server/app.js'
import { cleanup, createProject, createSource, testConfig, testDb } from '../helpers/test-utils.js'

const tools = { feed: true, saved: true, similar: true }
const credential = {
  access_token: 'fixture-access',
  refresh_token: 'fixture-refresh',
  expires: Date.now() + 600000,
  client_id: 'fixture',
  tools,
  resolvePublicMetadata: false,
}

test('loopback sign-in binds state, uses PKCE, rotates tokens once and clears the vault', async (t) => {
  let url: URL,
    saved: any,
    exchanges = 0
  const config = testConfig()
  t.after(() => fs.rmSync(config.dataDir, { recursive: true, force: true }))
  bindAlpha(config, {
    vault: {
      read: async () => saved,
      write: async (v) => {
        saved = v
      },
      clear: async () => {
        saved = null
      },
    },
    open: async (u) => {
      url = new URL(u)
    },
    capabilities: async () => tools,
    request: async (input, init) => {
      const u = String(input)
      if (u.endsWith('/register')) return Response.json({ client_id: 'client' })
      if (u.endsWith('/token')) {
        const form = new URLSearchParams(String(init?.body))
        assert.equal(form.get('resource'), 'https://api.alphaxiv.org/mcp/v1')
        if (!exchanges) assert.ok(form.get('code_verifier'))
        return Response.json({
          access_token: 'secret' + ++exchanges,
          refresh_token: 'rt',
          expires_in: exchanges === 1 ? 1 : 3600,
        })
      }
      assert.ok(u.endsWith('/revoke'))
      return new Response('')
    },
  })
  const auth = new AlphaAuth(config)
  t.after(() => auth.close())
  await auth.connect()
  const params = url!.searchParams
  assert.equal(params.get('code_challenge_method'), 'S256')
  const callback = params.get('redirect_uri') + '?code=one&state='
  assert.equal((await fetch(callback + 'bad')).status, 400)
  assert.equal((await fetch(callback + params.get('state'))).status, 200)
  const status = await auth.status()
  assert.equal(status.state, 'connected')
  assert.ok(!JSON.stringify(status).includes('secret'))
  await Promise.all([auth.token(), auth.token()])
  assert.equal(exchanges, 2)
  assert.equal(saved.access_token, 'secret2')
  await auth.disconnect()
  assert.equal(saved, null)
  await auth.connect()
  await auth.cancel()
  assert.equal((await auth.status()).state, 'disconnected')
})

test('read-only discovery filters private data, preserves rank, guards imports and rejects stale handles', async (t) => {
  const config = testConfig(),
    db = testDb(config),
    projectId = createProject(db),
    sourceId = createSource(db, projectId)
  db.prepare('UPDATE sources SET url=? WHERE id=?').run('https://arxiv.org/pdf/1706.03762v2', sourceId)
  let downloads = 0,
    searches = 0,
    libraries = 0
  const paper = { type: 'public', universal_paper_id: '2310.01234', title: 'Fixture' }
  bindAlpha(config, {
    vault: { read: async () => credential, write: async () => {}, clear: async () => {} },
    call: async (_token, name, args) => {
      if (name === 'get_for_you_feed')
        return { papers: [paper, { universal_paper_id: '1706.03762' }, { universal_paper_id: 'slug' }] }
      if (name === 'list_library') {
        libraries++
        return {
          folders: [
            {
              folder_id: 'a',
              name: 'Folder',
              parent_id: null,
              paper_count: 83,
              papers_truncated: true,
              papers: [paper, { ...paper, type: 'private', title: 'SECRET', universal_paper_id: '2401.11111' }],
            },
            {
              folder_id: 'b',
              name: 'Child',
              parent_id: 'a',
              paper_count: 1,
              papers_truncated: false,
              papers: [paper],
            },
          ],
        }
      }
      assert.equal(name, 'discover_papers')
      assert.deepEqual(args, { question: 'Which papers study learning?', keywords: ['learning'], difficulty: 3 })
      searches++
      return ['1706.03762', '2310.01234', '2310.01234', '2101.12345']
        .map(
          (id, i) =>
            i +
            1 +
            '. [ID=' +
            id +
            '] **Topic** (https://www.alphaxiv.org/abs/' +
            id +
            '). Published 2023-10-01\nA preview',
        )
        .join('\n')
    },
    request: async (input, init) => {
      assert.ok(!new Headers(init?.headers).has('authorization'))
      const u = new URL(String(input))
      if (u.hostname === 'export.arxiv.org') {
        assert.equal(u.searchParams.get('id_list'), '2310.01234')
        return new Response(
          '<feed><entry><id>http://arxiv.org/abs/2310.01234v2</id><title>Verified paper</title><author><name>First</name></author></entry></feed>',
        )
      }
      assert.equal(u.href, 'https://arxiv.org/pdf/2310.01234v2')
      downloads++
      return new Response(fs.readFileSync('test/fixtures/sample.pdf'))
    },
  })
  const app = await buildServer(config)
  t.after(async () => {
    await app.close()
    cleanup(config, db)
  })
  const { generation } = (await app.inject('/api/alphaxiv/status')).json()
  const post = async (path: string, data: object = {}, ok = true) => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/alphaxiv/' + path,
      payload: { generation, ...data },
    })
    assert.equal(response.statusCode === 200, ok, response.body)
    assert.doesNotMatch(response.body, /fixture-access|SECRET|2401\.11111/)
    return response.json()
  }
  const feed = await post('feed', { projectId })
  assert.deepEqual(
    feed.cards.map((c: any) => c.workId),
    ['2310.01234', '1706.03762', null],
  )
  assert.equal(feed.cards[1].matches[0].id, sourceId)
  const saved = await post('saved', { projectId, folderIds: ['a'], includeChildren: true })
  assert.equal(saved.cards.length, 1)
  assert.equal(saved.omitted, 1)
  assert.equal(saved.folders[0].truncated, true)
  assert.deepEqual(saved.cards[0].folders, ['Folder', 'Child'])
  await post('saved', { projectId, folderIds: ['b'] })
  assert.equal(libraries, 1)
  const similar = await post('similar', {
    projectId,
    sourceId,
    question: 'Which papers study learning?',
    keywords: ['learning'],
  })
  assert.deepEqual(
    similar.cards.map((c: any) => c.workId),
    ['2310.01234', '2101.12345'],
  )
  assert.equal(searches, 1)
  const candidateId = saved.cards[0].id
  await post('resolve', { projectId: createProject(db), candidateIds: [candidateId] }, false)
  const resolved = await post('resolve', { projectId, candidateIds: [candidateId] })
  assert.equal(resolved.cards[0].revision, 2)
  const args = { projectId, candidateId, operationId: randomUUID(), revision: 2 }
  await post('import', { ...args, url: 'https://example.com' }, false)
  const [added, repeat] = await Promise.all([post('import', args), post('import', args)])
  assert.equal(added.sourceId, repeat.sourceId)
  assert.equal(downloads, 1)
  assert.equal(
    (await post('import-status', { projectId, operationId: args.operationId })).sourceId,
    added.sourceId,
  )
  await post('import', { ...args, revision: 1 }, false)
  assert.equal((await post('import', { ...args, operationId: randomUUID() })).sourceId, added.sourceId)
  await post('disconnect')
  await post('import', args, false)
  assert.equal(db.prepare('SELECT id FROM sources WHERE project_id=?').all(projectId).length, 2)
})

test('disconnect during an uncooperative provider read never returns late account data', async (t) => {
  const config = testConfig(),
    db = testDb(config),
    projectId = createProject(db)
  const start = Promise.withResolvers<void>(),
    finish = Promise.withResolvers<void>()
  bindAlpha(config, {
    vault: { read: async () => credential, write: async () => {}, clear: async () => {} },
    call: async () => {
      start.resolve()
      await finish.promise
      return { papers: [{ universal_paper_id: '1706.03762', title: 'OLD_ACCOUNT' }] }
    },
    request: async () => new Response(null, { status: 503 }),
  })
  const app = await buildServer(config)
  t.after(async () => {
    await app.close()
    cleanup(config, db)
  })
  const status = await app.inject('/api/alphaxiv/status')
  assert.equal(status.headers['cache-control'], 'no-store')
  const { generation } = status.json()
  const delayed = app
    .inject({ method: 'POST', url: '/api/alphaxiv/feed', payload: { generation, projectId } })
    .then((x) => x)
  await start.promise
  const disconnected = await app.inject({
    method: 'POST',
    url: '/api/alphaxiv/disconnect',
    payload: { generation },
  })
  assert.match(disconnected.json().notice, /Revocation/)
  finish.resolve()
  const result = await delayed
  assert.notEqual(result.statusCode, 200)
  assert.doesNotMatch(result.body, /OLD_ACCOUNT/)
})
