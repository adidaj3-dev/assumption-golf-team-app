import { useCallback, useEffect, useState } from 'react'
import { api } from '../api.js'
import { shared } from '../ui.js'
import { toPar } from './coachUi.jsx'
import ProspectDetail from './ProspectDetail.jsx'
import ProspectForm from './ProspectForm.jsx'
import ProspectImport from './ProspectImport.jsx'
import { Choice, TEAMS, ui } from './scheduleUi.jsx'

const SHOW = [['open', 'To\u00a0decide'], ['climbing', 'Climbing'], ['yes', 'Yes'], ['no', 'No'], ['all', 'All']].map(([value, label]) => ({ value, label }))
const KIND = { junior: null, transfer: 'Transfer', watch: 'Watch only' }

// Players the coach is looking for, best for the team first. People who
// emailed are under Recruits.
export default function Prospects() {
  const [team, setTeam] = useState('men')
  const [show, setShow] = useState('open')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(null)
  const [view, setView] = useState(null) // { open: id }, 'add' or 'import'
  const [error, setError] = useState(null)

  const run = useCallback(async (call) => {
    setError(null)
    try {
      return await call()
    } catch (err) {
      setError(err.message)
      window.scrollTo(0, 0)
      return null
    }
  }, [])

  useEffect(() => {
    if (view) return
    let current = true
    // Wait for a pause in typing before searching.
    const timer = setTimeout(async () => {
      const answer = await run(() => api(`/prospects?${new URLSearchParams({ team, show, search })}`))
      if (current && answer) setPage(answer)
    }, search ? 300 : 0)
    return () => { current = false; clearTimeout(timer) }
  }, [team, show, search, view, run])

  const back = () => setView(null)
  const problem = error && <p style={ui.error} role="alert">{error}</p>
  if (view?.open) return <>{problem}<ProspectDetail id={view.open} run={run} onBack={back} /></>
  if (view === 'add') return <>{problem}<ProspectForm initial={{ team }} run={run} onCancel={back} onSaved={(p) => setView({ open: p.id })} /></>
  if (view === 'import') return <>{problem}<ProspectImport team={team} run={run} onBack={back} /></>

  return (
    <>
      {problem}
      <Choice label="Team" options={TEAMS} value={team} onChange={setTeam} />
      <Choice label="Which prospects" options={SHOW} value={show} onChange={setShow} />
      <input type="search" aria-label="Search by name" placeholder="Search by name" style={ui.input} value={search} onChange={(e) => setSearch(e.target.value)} />
      <div style={ui.actions}>
        <button style={ui.primaryBtn} onClick={() => setView('import')}>Bring in a list</button>
        <button style={ui.secondaryBtn} onClick={() => setView('add')}>Add one player</button>
      </div>
      {!page ? <p style={ui.muted}>Loading…</p> : (
        <>
          {page.learned.notes.map((n) => <p key={n} style={ui.muted}>{n}</p>)}
          {page.total === 0 && <p style={ui.muted}>No prospects yet. Bring in a rankings list or tournament results from a spreadsheet, or add someone you saw play.</p>}
          {page.total > 0 && page.matching === 0 && <p style={ui.muted}>Nobody here.</p>}
          <div style={{ marginTop: '1rem' }}>{page.prospects.map((p) => <Row key={p.id} p={p} onOpen={() => setView({ open: p.id })} />)}</div>
          {page.matching > page.prospects.length && <p style={ui.muted}>Showing the best {page.prospects.length} of {page.matching}. Search to find anyone else.</p>}
          {page.matching > 0 && <p style={ui.muted}><strong>Saves</strong> is how many strokes a round your team would drop if they joined, in the year they would arrive.</p>}
        </>
      )}
    </>
  )
}

function Row({ p, onOpen }) {
  const facts = [KIND[p.kind], p.grad_year && `Class of ${p.grad_year}`, p.average != null && `${toPar(p.average)} average`, p.gpa != null && `${p.gpa} GPA`, p.hometown]
  const note = p.improved != null ? `${p.improved} strokes better than when you said no`
    : p.ranking && `No. ${p.ranking.rank}, ${p.ranking.source}${p.ranking.climbing ? `, up ${p.ranking.up}` : ''}`
  return (
    <button style={shared.link} onClick={onOpen}>
      <span style={ui.cardTop}>
        <span style={ui.cardName}>{p.full_name}</span>
        <span style={ui.finish}>{p.strokes_saved == null ? 'No scores' : `Saves ${p.strokes_saved}`}</span>
      </span>
      <span style={{ ...ui.cardMeta, display: 'block' }}>{facts.filter(Boolean).join(' · ')}</span>
      {note && <span style={{ ...ui.cardMeta, display: 'block', fontWeight: p.improved != null || p.ranking?.climbing ? 650 : 400 }}>{note}</span>}
    </button>
  )
}
