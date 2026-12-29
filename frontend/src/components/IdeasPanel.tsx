// The Ideas tab: for each main idea of the paper, the earlier works it came from and the later papers that developed it,
// drawn as one vertical line with branches. Quotes are always the papers' own sentences; summaries are the assistant's.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Idea, IdeaMapRecord, IdeaNext, IdeaOrigin, NextRelation, OriginRelation, WeakReason } from '../../../src/shared/idea-map'
import { ideaMapApi } from '../lib/idea-map-api'
import { sourcesApi } from '../lib/api'
import { useAgent } from '../hooks/useAgent'
import AgentSelect from './AgentSelect'
import './idea-map.css'

const ORIGIN_LABELS: Record<OriginRelation, string> = { adopts: 'Adopted', adapts: 'Adapted', combines: 'Combined', replaces: 'Replaced', 'argues against': 'Argued against', related: 'Related work' }
const NEXT_LABELS: Record<NextRelation, string> = { extends: 'Extends it', changes: 'Changes it', 'applies elsewhere': 'Applies it elsewhere', combines: 'Combines it', challenges: 'Challenges it' }
const WEAK: Record<'from' | 'to', Record<WeakReason, string>> = {
  from: { mention: 'The sentence only mentions this work.', unnamed: 'The sentence does not cite this work directly.' },
  to: { mention: 'The sentence only mentions the idea, so check the paper before relying on this.', unnamed: 'The sentence does not name the paper you are reading, so check before relying on this.' },
}
const capital = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)
const count = (value: number, noun: string) => `${value.toLocaleString('en-US')} ${noun}${value === 1 ? '' : 's'}`

type Props = { projectId: string; sourceId: string; /** Brings a page of this paper into view. */ onPage: (page: number) => void }

export default function IdeasPanel({ projectId, sourceId, onPage }: Props) {
  const [record, setRecord] = useState<IdeaMapRecord | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState(0)
  const { agent, setAgent, agents, loading: agentsLoading } = useAgent()
  const running = record?.status === 'running'

  // A slow poll must not overwrite a newer action, such as cancelling or restarting the job.
  const request = useRef(0)
  const load = useCallback(async () => {
    const id = ++request.current
    const next = await ideaMapApi.get(projectId, sourceId)
    if (id === request.current) { setRecord(next); setError('') }
  }, [projectId, sourceId])
  useEffect(() => {
    void load().catch(e => setError((e as Error).message))
  }, [load])
  useEffect(() => {
    if (!running || busy) return
    let stopped = false
    const poll = async () => {
      try { await load() } catch { /* A failed poll is not a failed map. */ }
      if (!stopped) timer = setTimeout(poll, 1500)
    }
    let timer = setTimeout(poll, 1500)
    return () => { stopped = true; clearTimeout(timer) }
  }, [running, busy, load])

  const act = async (action: () => Promise<IdeaMapRecord>) => {
    ++request.current
    setBusy(true); setError('')
    try { setRecord(await action()) } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const start = (part: 'all' | 'next') => { if (part === 'all') setSelected(0); void act(() => ideaMapApi.start(projectId, sourceId, part, agent || undefined)) }
  const cancel = () => void act(() => ideaMapApi.cancel(projectId, sourceId))

  if (!record) return <div className="ideas"><p className={error ? 'ideas-error' : 'ideas-muted'} role={error ? 'alert' : undefined}>{error || 'Loading…'}</p></div>

  const { map } = record, idea = map?.ideas[Math.min(selected, map.ideas.length - 1)]
  const noAssistant = !agentsLoading && agents.length === 0
  const problem = error || (record.status === 'failed' && record.error !== map?.later.message ? record.error : '')
  const disabled = busy || agentsLoading || noAssistant
  const progress = running && <div className="ideas-progress" role="status">
    <span className="spinner" /><span>{record.stage === 'origins' ? 'Reading the paper and its references…' : 'Finding later papers… This can take a few minutes when Semantic Scholar is busy.'}</span>
    <button onClick={cancel} disabled={busy}>Cancel</button>
  </div>

  if (!map || !idea) return (
    <div className="ideas">
      <h2>Where did these ideas come from, and where did they lead?</h2>
      <p className="ideas-muted">pdfpal finds the paper's main ideas, the earlier works each one was built on, and the later papers that took it further. Every link shows the sentence behind it.</p>
      {problem && <p className="ideas-error" role="alert">{problem}</p>}
      {progress || <>
        <div className="ideas-start">
          <button className="ideas-primary" onClick={() => start('all')} disabled={disabled}>{record.status === 'failed' ? 'Try again' : 'Map the ideas'}</button>
          <AgentSelect agent={agent} setAgent={setAgent} agents={agents} />
        </div>
        <p className="ideas-muted ideas-small">{noAssistant ? 'Set up an assistant in AI settings first.' : 'Sends the paper\'s text to your assistant and looks the paper up on Semantic Scholar. Usually takes one to three minutes.'}</p>
      </>}
    </div>
  )

  return (
    <div className="ideas">
      {progress}
      {problem && <p className="ideas-error" role="alert">{problem}</p>}
      <div className="ideas-list" role="group" aria-label="Ideas in this paper">
        {map.ideas.map((item, i) => (
          <button key={i} aria-pressed={item === idea} onClick={() => setSelected(i)}>
            <span>{item.name}</span><small>{item.origins.length} earlier · {map.later.state === 'ready' ? item.next.length : '–'} later</small>
          </button>
        ))}
      </div>
      <IdeaRail key={`${selected}:${idea.name}:${idea.here}`} idea={idea} year={map.year} projectId={projectId} onPage={onPage} onAdded={() => void load().catch(() => {})}
        later={map.later.state === 'ready' ? 'No later paper was found that clearly develops this idea.' : map.later.state === 'pending' ? 'Looking for later papers…' : <>
          {map.later.message} {!running && <button className="ideas-link" onClick={() => start('next')} disabled={disabled}>Try again</button>}</>} />
      <footer className="ideas-muted ideas-small">
        {map.later.state === 'ready' && <p>{map.later.checked < map.later.total
          ? `Looked at ${map.later.checked.toLocaleString('en-US')} of the ${count(map.later.total, 'paper')} that cite this one.`
          : `Looked at ${map.later.total === 1 ? 'the 1 paper that cites' : `all ${count(map.later.total, 'paper')} that cite`} this one.`} Your assistant reviews up to 60 papers with available citing sentences.</p>}
        {map.truncated && <p>This document is very long, so only its first part was read.</p>}
        <p>Quotes are the papers' own words. The summaries are written by your assistant and can be wrong.</p>
        {!running && noAssistant && <p>Set up an assistant in AI settings to update this map.</p>}
        {!running && <div className="ideas-start"><button onClick={() => start('all')} disabled={disabled}>Make the map again</button><AgentSelect agent={agent} setAgent={setAgent} agents={agents} /></div>}
      </footer>
    </div>
  )
}

type Point = { y: number; soft: boolean }
type Lines = { height: number; here: number; from: Point[]; to: Point[] }

function IdeaRail({ idea, year, later, projectId, onPage, onAdded }: { idea: Idea; year: number | null; later: React.ReactNode; projectId: string; onPage: (page: number) => void; onAdded: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [showPassage, setShowPassage] = useState(false)
  const [lines, setLines] = useState<Lines | null>(null)
  // Rows grow when opened and wrap when the panel is resized, so the line follows their measured positions.
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const measure = () => {
      const top = element.getBoundingClientRect().top
      const points = (side: string) => [...element.querySelectorAll<HTMLElement>(`[data-side="${side}"]`)].map(row => ({ y: row.getBoundingClientRect().top - top + 19, soft: row.dataset.soft === 'true' }))
      const here = element.querySelector('.ideas-here')!.getBoundingClientRect()
      setLines({ height: element.offsetHeight, here: here.top - top + here.height / 2, from: points('from'), to: points('to') })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [idea])

  const shared = { projectId, onPage, onAdded }
  return (
    <div className="ideas-map" ref={box}>
      {lines && <Rail {...lines} />}
      <h3>Came from</h3>
      {idea.origins.length ? idea.origins.map(origin => <Row key={origin.title} side="from" item={origin} {...shared} />) : <p className="ideas-none">No earlier work was identified for this idea.</p>}
      <div className="ideas-here">
        <strong>{idea.name}</strong><span>{idea.here}{year ? ` (${year})` : ''}</span>
        {idea.quotes.length > 0 && <>
          <div className="ideas-actions">
            <button className="ideas-link" aria-expanded={showPassage} onClick={() => setShowPassage(!showPassage)}>
              {showPassage ? 'Hide passage' : 'Show passage'}
            </button>
            {!showPassage && idea.quotes[0]?.page && <button className="ideas-link" onClick={() => onPage(idea.quotes[0]!.page!)}>Page {idea.quotes[0].page}</button>}
          </div>
          {showPassage && idea.quotes.map((quote, i) => <figure key={i}>
            <blockquote>“{quote.text}”</blockquote>
            {quote.page && <figcaption><button className="ideas-link" onClick={() => onPage(quote.page!)}>Page {quote.page}</button></figcaption>}
          </figure>)}
        </>}
      </div>
      <h3>Led to</h3>
      {idea.next.length ? idea.next.map(next => <Row key={next.title} side="to" item={next} {...shared} />) : <p className="ideas-none">{later}</p>}
    </div>
  )
}

/** Earlier works join the line above this paper's idea; later papers branch off below it. Dashed links are weaker. */
function Rail({ height, here, from, to }: Lines) {
  const dash = (soft: boolean) => soft ? '4 4' : undefined
  return (
    <svg className="ideas-rail" width="46" height={height} aria-hidden="true" fill="none" strokeWidth="2">
      <g className="ideas-rail-from">
        {from[0] && <path d={`M12 ${from[0].y + 26} V${here}`} />}
        {from.map(({ y, soft }, i) => <g key={i}><path d={`M34 ${y} C34 ${y + 16} 12 ${y + 8} 12 ${y + 26}`} strokeDasharray={dash(soft)} /><circle cx="34" cy={y} r="5" className={soft ? 'soft' : ''} /></g>)}
      </g>
      <g className="ideas-rail-to">
        {to.length > 0 && <path d={`M12 ${here} V${to.at(-1)!.y - 26}`} />}
        {to.map(({ y, soft }, i) => <g key={i}><path d={`M12 ${y - 26} C12 ${y - 8} 34 ${y - 16} 34 ${y}`} strokeDasharray={dash(soft)} /><circle cx="34" cy={y} r="5" className={soft ? 'soft' : ''} /></g>)}
        <path d={`M12 ${here} H46`} /><circle cx="12" cy={here} r="8" />
      </g>
    </svg>
  )
}

type RowProps = { projectId: string; onPage: (page: number) => void; onAdded: () => void } & ({ side: 'from'; item: IdeaOrigin } | { side: 'to'; item: IdeaNext })

function Row(props: RowProps) {
  const { side, item, projectId, onPage, onAdded } = props
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState('')
  const head = props.side === 'from' ? props.item.idea : props.item.change
  const who = props.side === 'from' ? props.item.authors : props.item.name
  const label = props.side === 'from' ? ORIGIN_LABELS[props.item.relation] : NEXT_LABELS[props.item.relation]
  const add = async () => {
    setAdding('Adding…')
    try { await sourcesApi.addUrl(projectId, item.url!); setAdding(''); onAdded() } catch (e) { setAdding((e as Error).message) }
  }
  return (
    <div className="ideas-item">
      <button className="ideas-row" data-side={side} data-soft={!!item.weak || item.relation === 'related'} aria-expanded={open} onClick={() => setOpen(!open)}>
        <strong>{capital(head)}</strong>
        <span>{who}{item.year ? `, ${item.year}` : ''} · {label}</span>
        {item.library && <span className="ideas-held">In your library</span>}
        {item.weak && <span className="ideas-weak">Weak evidence</span>}
      </button>
      {open && <div className="ideas-evidence">
        <p>{item.how}</p>
        {item.quotes.map((quote, i) => <figure key={i}>
          <blockquote>“{quote.text}”</blockquote>
          <figcaption>{side === 'to' ? `${item.title}${item.authors ? ` (${item.authors})` : ''}` : quote.page
            ? <button className="ideas-link" onClick={() => onPage(quote.page!)}>This paper, page {quote.page}</button> : 'This paper'}</figcaption>
        </figure>)}
        {item.weak && <p className="ideas-weak">{WEAK[side][item.weak]}</p>}
        {side === 'from' && <p className="ideas-small">{item.title}</p>}
        <div className="ideas-actions">
          {item.library ? <button onClick={() => navigate(`/projects/${item.library!.project_id}/sources/${item.library!.source_id}`)}>Open in pdfpal</button>
            : item.url && <>
              <button onClick={() => void add()} disabled={adding === 'Adding…'}>Add to project</button>
              <a className="ideas-link" href={item.url} target="_blank" rel="noreferrer">View online</a>
            </>}
          {adding && <span role="status">{adding}</span>}
        </div>
      </div>}
    </div>
  )
}
