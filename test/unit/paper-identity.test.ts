import test from 'node:test'
import assert from 'node:assert/strict'
import { arxivFromUrl, parseArxivId, sourceArxivIdentity } from '../../src/core/paper-identity.js'
import { rewritePdfUrl } from '../../src/core/pdf.js'
import { paperIdFromUrl } from '../../src/core/research.js'

test('paper URLs preserve the requested revision while citation IDs refer to the work', () => {
  for (const url of [
    'https://arxiv.org/abs/1706.03762v1',
    'https://www.arxiv.org/html/1706.03762v1#s2',
    'https://www.alphaxiv.org/abs/1706.03762v1?utm_source=social',
    'https://alphaxiv.org/pdf/1706.03762v1.pdf',
    'https://www.alphaxiv.org/overview/1706.03762v1/',
  ]) {
    assert.deepEqual(arxivFromUrl(url), { workId: '1706.03762', version: 1 })
    assert.equal(paperIdFromUrl(url), 'arXiv:1706.03762')
    assert.equal(rewritePdfUrl(url), 'https://arxiv.org/pdf/1706.03762v1')
  }
  assert.deepEqual(arxivFromUrl('https://export.arxiv.org/pdf/1706.03762.pdf'), { workId: '1706.03762', version: null })
  assert.equal(rewritePdfUrl('https://arxiv.org/abs/hep-th/9901001v3'), 'https://arxiv.org/pdf/hep-th/9901001v3')
  assert.equal(paperIdFromUrl('https://arxiv.org/pdf/math/0309136v2.pdf'), 'arXiv:math/0309136')
  assert.deepEqual(parseArxivId('0704.0001'), { workId: '0704.0001', version: null })
})

test('unknown or deceptive URLs never acquire arXiv identity', () => {
  for (const path of [
    'https://evilarxiv.org/abs/1706.03762', 'https://arxiv.org.example.org/pdf/1706.03762',
    'https://example.org/?link=https://arxiv.org/abs/1706.03762', 'https://user@arxiv.org/pdf/1706.03762',
    'file:///arxiv.org/pdf/1706.03762', 'https://arxiv.org:99/abs/1706.03762',
    'https://www.alphaxiv.org/abs/2612.blog', 'https://arxiv.org/abs/1706.03762/extra',
    'https://arxiv.org/abs/1706.03762v0', 'https://arxiv.org/abs/1706.037620',
    'https://arxiv.org/abs/1713.12345', 'https://arxiv.org/abs/1706.03762v99999999999999999',
    'https://arxiv.org/abs/1706.03762v1.exe', 'https://arxiv.org/foo/1706.03762',
  ]) {
    assert.equal(arxivFromUrl(path), null, path)
    assert.equal(paperIdFromUrl(path), null, path)
  }
})

test('old unversioned imports cannot prove the revision that was originally requested', () => {
  const original_location = 'https://arxiv.org/abs/1706.03762v1'
  for (const url of ['https://arxiv.org/pdf/1706.03762', 'https://example.org/paper.pdf', null]) {
    assert.deepEqual(sourceArxivIdentity({ url, original_location }), { workId: '1706.03762', version: null })
  }
  const url = 'https://pdfs.assets.alphaxiv.org/1706.03762v7.pdf'
  assert.deepEqual(sourceArxivIdentity({ url, original_location }), { workId: '1706.03762', version: 7 })
  assert.equal(rewritePdfUrl(url), url)
})
