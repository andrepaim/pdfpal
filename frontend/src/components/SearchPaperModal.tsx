/**
 * SearchPaperModal.tsx — Add a source by URL, local PDF, or paper search.
 */
import { useState, useRef, type KeyboardEvent } from 'react'
import { sourcesApi, searchApi, type Source, type SearchResult } from '../lib/api'
import AlphaPanel from './alphaxiv/AlphaPanel'
import KindleBookForm from './KindleBookForm'

interface Props {
  projectId: string
  paused?: boolean
  onClose: (retain?: boolean) => void
  onAdded: (s: Source) => void
}

type Tab = 'url' | 'search' | 'upload' | 'kindle' | 'discover'

const MAX_PDF_SIZE = 25 * 1024 * 1024

const overlayStyle: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
}
const modalStyle: React.CSSProperties = {
  background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 16,
  padding: 24, width: 620, maxWidth: '96vw', maxHeight: '80vh', display: 'flex', flexDirection: 'column',
  boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
}
const inputStyle: React.CSSProperties = {
  width: '100%', background: '#0f0f0f', border: '1px solid var(--border)',
  borderRadius: 8, padding: '10px 14px', color: '#e5e7eb', fontSize: 13,
  fontFamily: 'inherit', boxSizing: 'border-box', outline: 'none',
}

function ResultCard({
  paper, projectId, existingUrls, onAdded,
}: {
  paper: SearchResult
  projectId: string
  existingUrls: Set<string>
  onAdded: (url: string) => void
}) {
  const [adding, setAdding] = useState(false)
  const [added, setAdded] = useState(false)
  const [err, setErr] = useState('')

  const targetUrl = paper.arxiv_url || paper.pdf_url
  const hasPdf = !!(paper.pdf_url || paper.arxiv_url)
  const isAlreadyAdded = targetUrl ? existingUrls.has(targetUrl) : false

  const handleAdd = async () => {
    if (!targetUrl) return
    setAdding(true); setErr('')
    try {
      await sourcesApi.addUrl(projectId, targetUrl)
      setAdded(true)
      onAdded(targetUrl)
    } catch (e: any) {
      setErr(e.message?.slice(0, 80) || 'Failed')
    } finally {
      setAdding(false)
    }
  }

  return (
    <div style={{
      background: '#151515', border: '1px solid var(--border)', borderRadius: 10,
      padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 5,
      opacity: hasPdf ? 1 : 0.5,
    }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: '#e5e7eb', lineHeight: 1.4 }}>
        {paper.title}
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {paper.authors && (
          <span style={{ fontSize: 11, color: '#6b7280', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {paper.authors}
          </span>
        )}
        {paper.year && <span style={{ fontSize: 10, color: '#4b5563', flexShrink: 0 }}>{paper.year}</span>}
        {paper.venue && <span style={{ fontSize: 10, color: '#4b5563', flexShrink: 0 }}>· {paper.venue}</span>}
        {paper.citation_count != null && (
          <span style={{ fontSize: 10, color: '#4b5563', flexShrink: 0 }}>· {paper.citation_count} citations</span>
        )}
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 2 }}>
        {paper.arxiv_url
          ? <span style={{ background: '#1e1b4b', border: '1px solid #312e81', color: '#818cf8', borderRadius: 4, padding: '1px 7px', fontSize: 10 }}>arXiv</span>
          : paper.pdf_url
            ? <span style={{ background: '#14532d', border: '1px solid #166534', color: '#4ade80', borderRadius: 4, padding: '1px 7px', fontSize: 10 }}>PDF</span>
            : <span style={{ background: '#1c1917', border: '1px solid #44403c', color: '#6b7280', borderRadius: 4, padding: '1px 7px', fontSize: 10 }}>No PDF</span>
        }
        <div style={{ flex: 1 }} />
        {paper.arxiv_url && (
          <a href={paper.arxiv_url} target="_blank" rel="noreferrer"
            style={{ color: '#6b7280', fontSize: 10, textDecoration: 'none' }}>🔗</a>
        )}
        {(isAlreadyAdded || added) ? (
          <span style={{ fontSize: 11, color: '#4ade80', fontWeight: 600 }}>✓ Added</span>
        ) : hasPdf ? (
          <button
            onClick={handleAdd}
            disabled={adding}
            style={{
              background: adding ? '#2a2a2a' : 'var(--accent)',
              color: '#fff', border: 'none', borderRadius: 6,
              padding: '4px 12px', fontSize: 11, fontWeight: 600,
              cursor: adding ? 'not-allowed' : 'pointer',
            }}
          >
            {adding ? <><span className="spinner" style={{ width: 8, height: 8, marginRight: 4 }} />Adding…</> : '＋ Add'}
          </button>
        ) : null}
      </div>
      {err && <div style={{ fontSize: 10, color: '#f87171' }}>⚠ {err}</div>}
    </div>
  )
}

export default function SearchPaperModal({ projectId, onClose: close, onAdded, paused }: Props) {
  const [tab, setTab] = useState<Tab>('search')
  const onClose = () => close(tab === 'discover')
  const [discovered, setDiscovered] = useState(false)
  // URL tab
  const [url, setUrl] = useState('')
  const [urlLoading, setUrlLoading] = useState(false)
  const [urlError, setUrlError] = useState('')
  // Upload tab
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  // Search tab
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState<SearchResult[] | null>(null)
  const [searchError, setSearchError] = useState('')
  const [addedUrls, setAddedUrls] = useState<Set<string>>(new Set())
  const inputRef = useRef<HTMLInputElement>(null)

  const handleAddUrl = async () => {
    if (!url.trim()) return
    setUrlLoading(true); setUrlError('')
    try {
      const result = await sourcesApi.addUrl(projectId, url.trim())
      onAdded({
        id: result.id, project_id: projectId, type: 'pdf',
        url: result.url, title: result.title, pages: result.pages,
        last_page_read: result.last_page_read ?? 1,
        collection_id: result.collection_id, excerpt: result.excerpt,
        created_at: result.created_at, accessed_at: result.accessed_at,
      })
    } catch (e: any) {
      setUrlError(e.message)
    } finally {
      setUrlLoading(false)
    }
  }

  const handleSearch = async () => {
    if (!query.trim() || query.trim().length < 3) return
    setSearching(true); setSearchError(''); setResults(null)
    try {
      const data = await searchApi.papers(query.trim())
      setResults(data.results)
      if (!data.results.length) setSearchError(data.error || 'No results found')
    } catch (e: any) {
      setSearchError(e.message)
    } finally {
      setSearching(false)
    }
  }

  const handleUpload = async () => {
    if (!file || uploading) return
    if (file.size > MAX_PDF_SIZE) {
      setUploadError('PDF files must be 25 MB or smaller.')
      return
    }
    setUploading(true); setUploadError('')
    try {
      onAdded(await sourcesApi.upload(projectId, file))
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Failed to import PDF')
    } finally {
      setUploading(false)
    }
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') handleSearch()
  }

  const tabBtn = (t: Tab, label: string) => (
    <button
      onClick={() => { if (t === 'discover') setDiscovered(true); setTab(t) }}
      style={{
        flex: '1 0 95px', background: 'none', border: 'none',
        borderBottom: `2px solid ${tab === t ? 'var(--accent)' : 'transparent'}`,
        color: tab === t ? '#e5e7eb' : '#6b7280',
        fontSize: 13, fontWeight: tab === t ? 600 : 400,
        padding: '8px 0', cursor: 'pointer',
      }}
    >{label}</button>
  )

  return (
    <div style={paused ? {display:'none'} : overlayStyle} onClick={onClose}>
      <div style={modalStyle} onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div style={{ marginBottom: 16 }}>
          <h3 style={{ color: '#fff', margin: '0 0 4px', fontSize: 15 }}>Add a source</h3>
          <p style={{ color: '#6b7280', fontSize: 12, margin: 0 }}>
            Search for a paper, upload a PDF, or link a Kindle book.
          </p>
        </div>

        {/* Tabs */}
        <div style={{ display: 'flex', flexWrap:'wrap', borderBottom: '1px solid var(--border)', marginBottom: 16, flexShrink: 0 }}>
          {tabBtn('search', '🔍 Search papers')}
          {tabBtn('discover', 'Discover')}
          {tabBtn('url', '🔗 Paste URL')}
          {tabBtn('upload', '📄 Upload PDF')}
          {tabBtn('kindle', 'Kindle book')}
        </div>

        {discovered && <div style={{display: tab==='discover'?'flex':'none',flexDirection:'column',minHeight:0}}>
          <AlphaPanel projectId={projectId} paused={paused || tab!=='discover'} onClose={onClose}/>
        </div>}
        {/* Search tab */}
        {tab === 'kindle' && <KindleBookForm projectId={projectId} onAdded={onAdded} onClose={onClose} />}
        {tab === 'search' && (
          <>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexShrink: 0 }}>
              <input
                ref={inputRef}
                autoFocus
                value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="e.g. Attention Is All You Need"
                style={{ ...inputStyle, flex: 1 }}
              />
              <button
                onClick={handleSearch}
                disabled={searching || query.trim().length < 3}
                style={{
                  background: searching || query.trim().length < 3 ? '#2a2a2a' : 'var(--accent)',
                  color: '#fff', border: 'none', borderRadius: 8,
                  padding: '0 16px', fontSize: 13, fontWeight: 600,
                  cursor: searching ? 'not-allowed' : 'pointer', flexShrink: 0,
                }}
              >
                {searching ? <span className="spinner" style={{ width: 14, height: 14 }} /> : 'Search'}
              </button>
            </div>

            <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {searching && (
                <div style={{ textAlign: 'center', paddingTop: 30, color: '#4b5563' }}>
                  <div className="spinner" style={{ margin: '0 auto 10px' }} />
                  <div style={{ fontSize: 12 }}>Searching OpenAlex…</div>
                </div>
              )}
              {!searching && searchError && (
                <div style={{ textAlign: 'center', paddingTop: 30, color: '#6b7280', fontSize: 13 }}>
                  {searchError}
                </div>
              )}
              {!searching && results && results.map((r, i) => (
                <ResultCard
                  key={r.s2_paper_id || i}
                  paper={r}
                  projectId={projectId}
                  existingUrls={addedUrls}
                  onAdded={url => setAddedUrls(prev => new Set([...prev, url]))}
                />
              ))}
              {!searching && results === null && !searchError && (
                <div style={{ textAlign: 'center', paddingTop: 30, color: '#4b5563', fontSize: 13 }}>
                  Type a paper title and press Enter or click Search
                </div>
              )}
            </div>
          </>
        )}

        {/* URL tab */}
        {tab === 'url' && (
          <>
            <input
              autoFocus
              value={url}
              onChange={e => setUrl(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleAddUrl()}
              placeholder="https://arxiv.org/abs/1234.56789"
              style={{ ...inputStyle, marginBottom: 10 }}
            />
            <p style={{ color: '#4b5563', fontSize: 11, margin: '0 0 16px' }}>
              Supports arXiv, OpenReview, ACL Anthology, PMLR, DOI links, or any direct .pdf URL.
            </p>
            {urlError && <div style={{ color: '#f87171', fontSize: 12, marginBottom: 12 }}>⚠️ {urlError}</div>}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={onClose} style={{ background: 'none', border: '1px solid var(--border)', color: '#9ca3af', borderRadius: 8, padding: '8px 16px', fontSize: 13, cursor: 'pointer' }}>
                Cancel
              </button>
              <button
                onClick={handleAddUrl}
                disabled={urlLoading || !url.trim()}
                style={{
                  background: urlLoading || !url.trim() ? '#3a3a3a' : 'var(--accent)',
                  color: '#fff', border: 'none', borderRadius: 8,
                  padding: '8px 16px', fontSize: 13, fontWeight: 600,
                  cursor: urlLoading ? 'not-allowed' : 'pointer',
                }}
              >
                {urlLoading ? <><span className="spinner" style={{ width: 14, height: 14, marginRight: 8 }} />Fetching…</> : 'Add Source'}
              </button>
            </div>
          </>
        )}

        {tab === 'upload' && (
          <>
            <label htmlFor="source-pdf-file" style={{ color: '#e5e7eb', fontSize: 13, marginBottom: 8 }}>
              Choose a PDF file
            </label>
            <input
              id="source-pdf-file"
              type="file"
              accept=".pdf,application/pdf"
              disabled={uploading}
              onChange={e => {
                const selected = e.target.files?.[0] ?? null
                setFile(selected)
                setUploadError(selected && selected.size > MAX_PDF_SIZE ? 'PDF files must be 25 MB or smaller.' : '')
              }}
              style={{ ...inputStyle, marginBottom: 10 }}
            />
            <p style={{ color: '#6b7280', fontSize: 11, margin: '0 0 16px' }}>
              PDF files up to 25 MB. A copy will be saved in your library.
            </p>
            {uploadError && <div role="alert" style={{ color: '#f87171', fontSize: 12, marginBottom: 12 }}>{uploadError}</div>}
            {uploading && <p role="status" style={{ color: '#9ca3af', fontSize: 12 }}>Uploading and indexing your PDF…</p>}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={onClose} style={{ background: 'none', border: '1px solid var(--border)', color: '#9ca3af', borderRadius: 8, padding: '8px 16px', fontSize: 13, cursor: 'pointer' }}>
                Cancel
              </button>
              <button
                onClick={handleUpload}
                disabled={uploading || !file || file.size > MAX_PDF_SIZE}
                style={{
                  background: uploading || !file || file.size > MAX_PDF_SIZE ? '#3a3a3a' : 'var(--accent)',
                  color: '#fff', border: 'none', borderRadius: 8,
                  padding: '8px 16px', fontSize: 13, fontWeight: 600,
                  cursor: uploading ? 'not-allowed' : 'pointer',
                }}
              >
                {uploading ? 'Importing…' : 'Import PDF'}
              </button>
            </div>
          </>
        )}

        {/* Close button for search tab */}
        {tab === 'search' && (
          <div style={{ marginTop: 12, flexShrink: 0, textAlign: 'right' }}>
            <button onClick={onClose} style={{ background: 'none', border: '1px solid var(--border)', color: '#9ca3af', borderRadius: 8, padding: '6px 14px', fontSize: 12, cursor: 'pointer' }}>
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
