import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { buildServer } from '../../src/server/app.js'
import { NoteService } from '../../src/core/notes.js'
import { SourceService } from '../../src/core/sources.js'
import { cleanup, createProject, testConfig, testDb } from '../helpers/test-utils.js'

const arxiv = 'https://arxiv.org/pdf/1706.03762v7'
const alpha = 'https://www.alphaxiv.org/abs/1706.03762v7'
const sample = fs.readFileSync('test/fixtures/sample.pdf')

function mockPapers() {
  const original = globalThis.fetch
  globalThis.fetch = async input => {
    const url = String(input)
    if (url.includes('api.semanticscholar.org/')) return Response.json({ title: 'Fixture' })
    const bytes = url.includes('v1') ? Buffer.concat([sample, Buffer.from('\n% v1')]) : sample
    const response = new Response(bytes)
    Object.defineProperty(response, 'url', { value: url })
    return response
  }
  return () => { globalThis.fetch = original }
}

for (const [first, second] of [[arxiv, alpha], [alpha, arxiv]]) {
  test(`URL imports reuse a project's file, chunks and progress starting at ${first}`, async () => {
    const config = testConfig(), db = testDb(config), app = await buildServer(config)
    const restore = mockPapers()
    try {
      const project = createProject(db)
      const collection = (await app.inject({ method: 'POST', url: `/api/projects/${project}/collections`, payload: { name: 'Keep' } })).json()
      const url = `/api/projects/${project}/sources`
      const added = (await app.inject({ method: 'POST', url, payload: { url: first, collection_id: collection.id, title: 'Mine' } })).json()
      assert.equal(added.pages, 2)
      const service = new SourceService(db, config)
      service.setLastPageRead(project, added.id, 2)
      const chunks = () => db.prepare('SELECT id FROM source_chunks ORDER BY id').all()
      const before = chunks()
      assert.ok(before.length)
      const again = (await app.inject({ method: 'POST', url: '/api/extract', payload: { project_id: project, url: second } })).json()
      assert.equal(again.id, added.id)
      assert.equal(again.title, 'Mine')
      assert.equal(again.last_page_read, 2)
      assert.equal(again.collection_id, collection.id)
      assert.deepEqual(chunks(), before)
      assert.equal(service.list(project).length, 1)
      assert.equal(fs.readdirSync(config.filesDir).length, 1)
      const other = await service.add(createProject(db), second)
      assert.notEqual(other.id, added.id)
    } finally { restore(); await app.close(); cleanup(config, db) }
  })
}

test('concurrent aliases, different revisions and the CLI override preserve independent copies', async () => {
  const config = testConfig(), db = testDb(config), service = new SourceService(db, config)
  const restore = mockPapers()
  try {
    const project = createProject(db)
    const [one, two] = await Promise.all([service.add(project, alpha), service.add(project, arxiv)])
    assert.equal(one.id, two.id)
    const earlier = await service.add(project, 'https://arxiv.org/abs/1706.03762v1')
    assert.notEqual(earlier.id, one.id)
    assert.equal(earlier.url, 'https://arxiv.org/pdf/1706.03762v1')
    assert.deepEqual(fs.readFileSync(service.pdfPath(one)!), sample)
    const copy = await service.add(project, arxiv, undefined, undefined, {
      sourceId: randomUUID(), deduplicate: false, committed: () => {},
    })
    assert.notEqual(copy.id, one.id)
    assert.equal(service.list(project).length, 3)
  } finally { restore(); cleanup(config, db) }
})

test('a different revision cannot replace a saved file through a redirect or refetch', async () => {
  const config = testConfig(), db = testDb(config), service = new SourceService(db, config)
  const restore = mockPapers()
  try {
    const project = createProject(db)
    const source = await service.add(project, 'https://arxiv.org/abs/1706.03762')
    globalThis.fetch = async () => {
      const response = new Response(Buffer.concat([sample, Buffer.from('\n% revision 8')]))
      Object.defineProperty(response, 'url', { value: 'https://arxiv.org/pdf/1706.03762v8' })
      return response
    }
    await assert.rejects(service.add(project, alpha), { code: 'PAPER_VERSION_MISMATCH' })
    await assert.rejects(service.reindex(project, source.id, true), { code: 'PAPER_CONTENT_CHANGED' })
    assert.deepEqual(fs.readFileSync(service.pdfPath(source)!), sample)
    assert.equal(service.list(project).length, 1)
  } finally { restore(); cleanup(config, db) }
})

test('a missing local copy can be recovered by hash without losing notes or progress', async () => {
  const config = testConfig(), db = testDb(config), service = new SourceService(db, config)
  const restore = mockPapers()
  try {
    const project = createProject(db)
    const source = await service.add(project, 'https://pdfs.assets.alphaxiv.org/1706.03762v7.pdf')
    service.setLastPageRead(project, source.id, 2)
    const notes = new NoteService(db, config)
    const note = notes.create(project, { title: 'Keep', content: 'My notes', sourceSelector: source.id })
    fs.unlinkSync(service.pdfPath(source)!)
    const recovered = await service.add(project, arxiv)
    assert.equal(recovered.id, source.id)
    assert.equal(recovered.last_page_read, 2)
    assert.deepEqual(fs.readFileSync(service.pdfPath(recovered)!), sample)
    assert.equal(notes.resolve(project, note.id).source_id, source.id)
    assert.equal(notes.resolve(project, note.id).content, 'My notes')
  } finally { restore(); cleanup(config, db) }
})
