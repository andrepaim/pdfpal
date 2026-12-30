import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { alphaApi, collectionsApi, projectsApi, type Collection } from '../../lib/api'
import type { AlphaStatus, Candidate, Folder, Receipt, Snapshot } from '../../../../src/shared/alphaxiv'
import { arxivFromUrl } from '../../../../src/core/paper-identity'
import './alpha.css'

interface Props {
  projectId: string
  seed?: { id: string; title: string; url: string }
  onClose?: () => void
  paused?: boolean
}
type Mode = 'feed' | 'saved' | 'similar'
type Row = { card: Candidate; result?: Receipt; error?: string; operationId?: string }
const message = (error: unknown) => (error instanceof Error ? error.message : 'Request failed.')
const toggle = (ids: string[], id: string) =>
  ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]

export default function AlphaPanel(props: Props) {
  const [status, setStatus] = useState<AlphaStatus>()
  const [error, setError] = useState('')
  const [waiting, setWaiting] = useState(false)
  const epoch = useRef(0)
  const changing = useRef(false)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function check() {
      const n = epoch.current
      try {
        const next = await alphaApi.status()
        if (active && !changing.current && n === epoch.current) {
          setStatus(next)
          setError((old) => (old.startsWith('Discovery needs') ? '' : old))
        }
      } catch {
        if (active) setError('Discovery needs a local PDFPal server.')
      }
      if (active) timer = setTimeout(check, 2000)
    }
    void check()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [])
  async function change(action: 'connect' | 'disconnect' | 'cancel-connect' | 'preferences', enabled = false) {
    if (!status) return
    epoch.current++
    changing.current = true
    setWaiting(true)
    setError('')
    const { generation } = status
    try {
      if (action === 'disconnect') setStatus(undefined)
      setStatus(
        await (action === 'preferences'
          ? alphaApi.post(action, { generation, resolvePublicMetadata: enabled })
          : alphaApi.post(action, { generation })),
      )
    } catch (e) {
      setError(message(e))
    } finally {
      changing.current = false
      epoch.current++
      setWaiting(false)
    }
  }
  const active = status?.state === 'connected'
  return (
    <section className="ax" aria-label="alphaXiv discovery">
      <div className="ax-line">
        <strong>alphaXiv</strong>
        <small>{active ? 'Connected' : 'Preview'}</small>
        <span className="ax-fill" />
        {status && status.state !== 'disconnected' && (
          <button
            disabled={waiting}
            onClick={() => void change(status.state === 'connecting' ? 'cancel-connect' : 'disconnect')}
          >
            {status.state === 'connecting'
              ? 'Cancel sign-in'
              : status.state === 'connected'
                ? 'Disconnect'
                : 'Clear connection'}
          </button>
        )}
        {props.onClose && <button onClick={props.onClose}>Done</button>}
      </div>
      {status?.notice && <p role="alert">{status.notice}</p>}
      {error && <p role="alert">{error}</p>}
      {status?.state === 'disconnected' && (
        <div className="ax-intro">
          <h3>{props.seed ? 'Explore related research' : 'Discover papers from your account'}</h3>
          <p>
            Read personalized suggestions and copy selected public bookmarks to this project. Similar uses alphaXiv
            assistant quota only when you submit a question.
          </p>
          <p>
            Sign in through your browser. PDFPal uses read-only tools.{' '}
            {status.persistent
              ? 'Your system credential store protects this connection.'
              : 'The connection lasts until the local server stops.'}
          </p>
          <button className="primary" disabled={waiting} onClick={() => void change('connect')}>
            Connect alphaXiv
          </button>
        </div>
      )}
      {status?.state === 'connecting' && (
        <p>Finish signing in through your browser. This window updates automatically.</p>
      )}
      {status?.state === 'reconnect' && <p>Clear the expired connection and sign in again.</p>}
      {active && status && (
        <Discovery
          key={status.generation + props.projectId + props.seed?.id}
          {...props}
          status={status}
          preference={(v) => void change('preferences', v)}
        />
      )}
    </section>
  )
}

function Discovery({
  projectId,
  seed,
  status,
  preference,
  paused,
}: Props & { status: AlphaStatus; preference: (v: boolean) => void }) {
  const { generation, tools } = status
  const navigate = useNavigate()
  const identity = seed && arxivFromUrl(seed.url)
  const [mode, setMode] = useState<Mode>(seed ? 'similar' : 'feed')
  const [question, setQuestion] = useState(
    identity && seed?.title ? 'Which papers explore the ideas in “' + seed.title.slice(0, 400) + '”?' : '',
  )
  const [keywords, setKeywords] = useState(
    identity
      ? (seed?.title
          .split(/\s+/)
          .filter((w) => w.length > 4)
          .slice(0, 4)
          .join(', ') ?? '')
      : '',
  )
  const [priority, setPriority] = useState<'' | 'recency' | 'historical'>('')
  const [project, setProject] = useState('')
  const [collections, setCollections] = useState<Collection[]>([])
  const [destination, setDestination] = useState('')
  const [folders, setFolders] = useState<Folder[]>([])
  const [chosen, setChosen] = useState<string[]>([])
  const [children, setChildren] = useState(false)
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [hide, setHide] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [review, setReview] = useState<Row[]>([])
  const [confirmed, setConfirmed] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const stop = useRef(false)
  const running = useRef<AbortController | null>(null)
  const done = useRef(false)
  useEffect(() => {
    done.current = false
    void projectsApi
      .get(projectId)
      .then((p) => setProject(p.title))
      .catch(() => setError('Project unavailable.'))
    void collectionsApi
      .list(projectId)
      .then(setCollections)
      .catch(() => setError('Collections unavailable.'))
    return () => {
      done.current = true
      stop.current = true
      running.current?.abort()
    }
  }, [projectId])
  useEffect(() => {
    if (paused) stop.current = true
  }, [paused])
  const cards = snapshot?.cards ?? []
  const visible = cards.filter((p) => !hide || p.state !== 'existing')
  const eligible = visible.filter((p) => p.workId && p.state !== 'existing')
  const open = (id: string) => navigate('/projects/' + projectId + '/sources/' + id)
  function reset() {
    setSnapshot(undefined)
    setSelected([])
    setReview([])
    setConfirmed([])
    setError('')
  }
  async function run(label: string, fn: (signal: AbortSignal) => Promise<void>) {
    if (running.current) return
    const controller = new AbortController()
    running.current = controller
    setBusy(label)
    setError('')
    try {
      await fn(controller.signal)
    } catch (e) {
      if (!controller.signal.aborted) setError(message(e))
    } finally {
      running.current = null
      setBusy('')
    }
  }
  async function hydrate(list: Candidate[], signal: AbortSignal) {
    const updated = new Map<string, Candidate>()
    let missing = 0
    for (let i = 0; i < list.length; i += 50) {
      signal.throwIfAborted()
      const candidateIds = list.slice(i, i + 50).map((p) => p.id)
      const data = await alphaApi.post('resolve', { generation, projectId, candidateIds }, signal)
      for (const p of data.cards) updated.set(p.id, p)
      missing += data.missing
      setSnapshot((old) => old && { ...old, cards: old.cards.map((p) => updated.get(p.id) ?? p) })
    }
    if (missing) setError('arXiv could not verify ' + missing + ' paper(s). Unresolved papers cannot be imported.')
    return list.map((p) => updated.get(p.id) ?? p)
  }
  function load(next: Mode, refresh = false, show = false) {
    if (mode !== next) {
      reset()
      setMode(next)
    }
    if (!tools[next]) return
    void run(next === 'similar' ? 'Finding papers…' : 'Loading…', async (signal) => {
      if (next === 'saved' && !show) {
        const data = await alphaApi.post('folders', { generation, refresh }, signal)
        setFolders(data.folders)
        setChosen([])
        reset()
        return
      }
      const base = { generation, projectId }
      const data =
        next === 'feed'
          ? await alphaApi.post('feed', { ...base, limit: 20, refresh }, signal)
          : next === 'saved'
            ? await alphaApi.post(
                'saved',
                { ...base, folderIds: chosen, includeChildren: children, refresh },
                signal,
              )
            : await alphaApi.post(
                'similar',
                {
                  ...base,
                  sourceId: seed!.id,
                  question,
                  keywords: keywords
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                  priority: priority || undefined,
                },
                signal,
              )
      setSnapshot(data)
      setSelected([])
      setReview([])
      setHide(false)
      if (status.resolvePublicMetadata)
        await hydrate(
          data.cards.filter((p) => p.workId && p.state !== 'existing'),
          signal,
        )
    })
  }
  function prepare(list: Candidate[]) {
    void run('Verifying revisions…', async (signal) => {
      const updated = await hydrate(
        list.filter((p) => !p.revision),
        signal,
      )
      const ready = list.map((p) => updated.find((row) => row.id === p.id) ?? p).filter((p) => p.revision)
      setConfirmed([])
      setReview(ready.map((card) => ({ card })))
    })
  }
  const needingConsent = (p: Candidate) => p.state === 'review_version' && !confirmed.includes(p.id)
  const queue = review.filter((r) => !r.result?.sourceId && r.card.state !== 'existing' && !needingConsent(r.card))
  const failures = queue.filter((r) => r.error)
  const completed = review.filter((r) => r.result?.sourceId || r.card.state === 'existing').length
  function process(rows: Row[]) {
    stop.current = false
    void run('Importing…', async () => {
      for (const row of rows) {
        if (stop.current || done.current) break
        const update = (patch: Partial<Row>) =>
          setReview((old) => old.map((r) => (r.card.id === row.card.id ? { ...r, ...patch } : r)))
        const operationId = row.operationId ?? crypto.randomUUID()
        update({ operationId, error: undefined, result: { status: 'running' } })
        const base = { generation, projectId, operationId }
        try {
          let result: Receipt
          try {
            result = await alphaApi.post('import', {
              ...base,
              collectionId: destination || null,
              candidateId: row.card.id,
              revision: row.card.revision!,
              keepBoth: confirmed.includes(row.card.id),
            })
          } catch (e) {
            if (e instanceof Error && 'code' in e) throw e
            result = await alphaApi.post('import-status', base)
          }
          if (!result.sourceId) throw new Error('Import unconfirmed. Recheck this project before retrying.')
          update({ result })
          setSnapshot(
            (old) =>
              old && {
                ...old,
                cards: old.cards.map((c) =>
                  c.id === row.card.id
                    ? { ...c, state: 'existing', matches: [{ id: result.sourceId!, revision: c.revision }] }
                    : c,
                ),
              },
          )
          window.dispatchEvent(new Event('pdfpal:sources-changed'))
        } catch (e) {
          update({
            result: undefined,
            error: message(e),
            operationId: e instanceof Error && 'code' in e ? undefined : operationId,
          })
        }
      }
    })
  }
  const picker = (
    <label className="ax-line">
      Destination
      <select
        disabled={!!busy || review.length > 0}
        value={destination}
        onChange={(e) => setDestination(e.target.value)}
      >
        <option value="">{project} · Unfiled</option>
        {collections.map((c) => (
          <option key={c.id} value={c.id}>
            {project} / {c.name}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <>
      {picker}
      {busy && (
        <div className="ax-line" role="status">
          {busy}
          {busy === 'Importing…' ? (
            <button
              onClick={() => {
                stop.current = true
              }}
            >
              Stop after current paper
            </button>
          ) : (
            <button onClick={() => running.current?.abort()}>Cancel</button>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {review.length > 0 ? (
        <div className="ax-list">
          <strong>Review {review.length} paper(s)</strong>
          <small>
            {completed} in project · {failures.length} failed · {review.length - completed - failures.length}{' '}
            pending
          </small>
          <p>
            Download these revisions from arXiv (25 MiB each at most). Existing copies keep their annotations. Your
            usual PDFPal sync settings apply. Disconnecting keeps imported papers.
          </p>
          {review.map(({ card, result, error }) => {
            const same =
              card.state === 'existing' ? card.matches.find((m) => m.revision === card.revision)?.id : undefined
            const id = result?.sourceId ?? same
            return (
              <article key={card.id}>
                <strong>
                  {card.title || card.workId} · v{card.revision}
                </strong>
                {card.state === 'review_version' && !id && (
                  <label>
                    <input
                      type="checkbox"
                      disabled={!!busy}
                      checked={confirmed.includes(card.id)}
                      onChange={() => setConfirmed(toggle(confirmed, card.id))}
                    />{' '}
                    Keep both if files differ. Project version{' '}
                    {card.matches.map((m) => (m.revision ? 'v' + m.revision : 'unknown')).join(', ')}.
                  </label>
                )}
                {error && <p role="alert">{error}</p>}
                {result?.status === 'running' && <small>Saving…</small>}
                {id && (
                  <div className="ax-line">
                    <span>
                      {same || result?.status === 'existing'
                        ? 'Already in project'
                        : result?.searchable === false
                          ? 'Saved · no searchable text'
                          : 'Saved'}
                    </span>
                    <button onClick={() => open(id)}>Open</button>
                  </div>
                )}
              </article>
            )
          })}
          <div className="ax-line">
            {!!queue.length && (
              <button
                className="primary"
                disabled={!!busy}
                onClick={() => process(failures.length ? failures : queue)}
              >
                {failures.length ? 'Retry failed' : 'Import ' + queue.length}
              </button>
            )}
            <button
              disabled={!!busy}
              onClick={() => {
                setReview([])
                setSelected([])
              }}
            >
              Back to papers
            </button>
          </div>
        </div>
      ) : (
        <>
          {!seed && (
            <div className="ax-line">
              <button disabled={!!busy} aria-pressed={mode === 'feed' && !!snapshot} onClick={() => load('feed')}>
                For You
              </button>
              <button disabled={!!busy} aria-pressed={mode === 'saved'} onClick={() => load('saved')}>
                Saved
              </button>
              {(snapshot || mode === 'saved') && (
                <button disabled={!!busy} onClick={() => load(mode, true, !!snapshot)}>
                  Refresh
                </button>
              )}
            </div>
          )}
          {!tools[mode] ? (
            <p>This tool is unavailable on your alphaXiv connection.</p>
          ) : (
            <>
              {mode === 'feed' && (
                <p>
                  Choose For You for your account feed across projects. New accounts may see starter suggestions.
                </p>
              )}
              {mode === 'similar' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    load('similar')
                  }}
                >
                  <strong>Topic matches from alphaXiv</strong>
                  {identity && (
                    <a href={'https://www.alphaxiv.org/abs/' + identity.workId} target="_blank" rel="noreferrer">
                      Open on alphaXiv ↗
                    </a>
                  )}
                  <label>
                    Question
                    <textarea
                      required
                      minLength={4}
                      maxLength={600}
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                    />
                  </label>
                  <label>
                    Keywords (comma separated)
                    <input required value={keywords} onChange={(e) => setKeywords(e.target.value)} />
                  </label>
                  <select
                    aria-label="Priority"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as typeof priority)}
                  >
                    <option value="">No priority</option>
                    <option value="recency">Recent</option>
                    <option value="historical">Foundational</option>
                  </select>
                  <p>
                    Each search uses alphaXiv assistant quota, even if cancelled. Only these fields and difficulty
                    3 are sent. Results match your question and can differ from web suggestions.
                  </p>
                  <button className="primary" disabled={!!busy}>
                    Find papers
                  </button>
                </form>
              )}
              {mode === 'saved' && (
                <>
                  <p>
                    One-way import. Showing papers requests all folders from alphaXiv. Only selected folders appear
                    below.
                  </p>
                  <div className="ax-folders">
                    {folders.map((f) => (
                      <label key={f.id}>
                        <input
                          type="checkbox"
                          disabled={!!busy}
                          checked={chosen.includes(f.id)}
                          onChange={() => {
                            setChosen(toggle(chosen, f.id))
                            reset()
                          }}
                        />
                        {folders.find((p) => p.id === f.parent)?.name}
                        {f.parent ? ' / ' : ''}
                        {f.name} ({f.count}) {f.sharing}
                      </label>
                    ))}
                    {!busy && !folders.length && <p>No folders found.</p>}
                  </div>
                  <div className="ax-line">
                    <label>
                      <input
                        type="checkbox"
                        disabled={!!busy}
                        checked={children}
                        onChange={() => {
                          setChildren(!children)
                          reset()
                        }}
                      />{' '}
                      Include subfolders
                    </label>
                    <button disabled={!chosen.length || !!busy} onClick={() => load('saved', false, true)}>
                      Show papers
                    </button>
                  </div>
                  {snapshot?.folders
                    .filter((f) => f.truncated)
                    .map((f) => (
                      <p key={f.id} role="alert">
                        {f.name} shows {f.returned} of {f.count} by publication date. Older papers may be missing.
                        Use Paste URL to add them.
                      </p>
                    ))}
                </>
              )}
              <label>
                <input
                  type="checkbox"
                  disabled={!!busy}
                  checked={!!status.resolvePublicMetadata}
                  onChange={(e) => preference(e.target.checked)}
                />{' '}
                Automatically send public IDs to arXiv for details on future results
              </label>
              {snapshot && (
                <>
                  {snapshot.warning && <p>{snapshot.warning}</p>}
                  <small>
                    {eligible.length} eligible · {cards.length} results · {snapshot.omitted} omitted ·{' '}
                    {new Date(snapshot.fetched).toLocaleTimeString()}
                  </small>
                  <div className="ax-line">
                    <label>
                      <input
                        type="checkbox"
                        checked={hide}
                        onChange={() => {
                          setHide(!hide)
                          setSelected([])
                        }}
                      />{' '}
                      Hide existing
                    </label>
                    {mode === 'saved' && (
                      <>
                        <button
                          disabled={!!busy || !eligible.length}
                          onClick={() => setSelected(eligible.map((c) => c.id))}
                        >
                          Select visible
                        </button>
                        <button
                          className="primary"
                          disabled={!!busy || !selected.length}
                          onClick={() => prepare(eligible.filter((c) => selected.includes(c.id)))}
                        >
                          Review {selected.length}
                        </button>
                      </>
                    )}
                  </div>
                  <small>Load details and review send selected public IDs to arXiv.</small>
                  {!visible.length && (
                    <p>
                      {cards.length ? 'All results hidden. Clear Hide existing to see them.' : 'No papers found.'}
                    </p>
                  )}
                  <div className="ax-list">
                    {visible.map((p) => (
                      <article key={p.id}>
                        <div className="ax-line">
                          {mode === 'saved' && p.workId && p.state !== 'existing' && (
                            <input
                              type="checkbox"
                              aria-label={'Select ' + (p.title || p.workId)}
                              checked={selected.includes(p.id)}
                              onChange={() => setSelected(toggle(selected, p.id))}
                            />
                          )}
                          <small>
                            #{p.rank} · {p.workId ?? 'Other paper'}
                            {p.revision ? 'v' + p.revision : ''} {p.date?.slice(0, 4)} {p.folders.join(' · ')}
                          </small>
                        </div>
                        <strong>{p.title || p.workId || 'Unavailable title'}</strong>
                        {p.authors.length > 0 && <small>{p.authors.join(', ')}</small>}
                        {p.preview && (
                          <details>
                            <summary>Preview</summary>
                            <p>{p.preview}</p>
                          </details>
                        )}
                        <div className="ax-line">
                          {p.matches.map((m) => (
                            <button key={m.id} onClick={() => open(m.id)}>
                              Open existing {m.revision ? 'v' + m.revision : ''}
                            </button>
                          ))}
                          {p.workId && p.state !== 'existing' && (
                            <>
                              {!p.revision && (
                                <button
                                  disabled={!!busy}
                                  onClick={() =>
                                    void run('Loading details…', (s) => hydrate([p], s).then(() => {}))
                                  }
                                >
                                  Load details
                                </button>
                              )}
                              <button disabled={!!busy} onClick={() => prepare([p])}>
                                {p.matches.length ? 'Review version' : 'Review'}
                              </button>
                            </>
                          )}
                          {p.link && (
                            <a href={p.link} target="_blank" rel="noreferrer">
                              alphaXiv ↗
                            </a>
                          )}
                          {!p.workId && <small>PDF import unavailable</small>}
                        </div>
                      </article>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </>
  )
}
