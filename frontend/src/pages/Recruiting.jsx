import { useCallback, useEffect, useState } from 'react'
import { api } from '../api.js'
import Prospects from '../components/Prospects.jsx'
import RecruitDetail from '../components/RecruitDetail.jsx'
import RecruitingRules from '../components/RecruitingRules.jsx'
import RecruitingSetup from '../components/RecruitingSetup.jsx'
import { FIT, needsCoach, RecruitRow } from '../components/recruitingUi.jsx'
import { Choice, TEAM_FILTERS, ui } from '../components/scheduleUi.jsx'

const FIT_ORDER = ['meets', 'close', 'unknown', 'below']

// Coach only: recruits the assistant found in email, and the replies it
// drafted. Nothing is sent from here until the coach presses Send on a reply.
export default function Recruiting({ recruitId, go }) {
  const [data, setData] = useState(null)
  const [tab, setTab] = useState('review')
  const [error, setError] = useState(null)

  // run(() => api(...)) does something and shows why if it fails. When the
  // answer is the whole page's data, the page updates from it.
  const run = useCallback(async (call) => {
    setError(null)
    try {
      const answer = await call()
      if (answer?.recruits) setData(answer)
      return answer
    } catch (err) {
      setError(err.message)
      window.scrollTo(0, 0)
      return null
    }
  }, [])

  useEffect(() => { if (!recruitId) run(() => api('/recruiting')) }, [recruitId, run])

  // While emails are being read, look again every few seconds.
  const reading = data?.status.claude && !data.status.paused && data.inbox.some((m) => ['new', 'reading'].includes(m.status))
  useEffect(() => {
    if (!reading || recruitId) return
    const timer = setInterval(() => api('/recruiting').then(setData).catch(() => {}), 6000)
    return () => clearInterval(timer)
  }, [reading, recruitId])

  if (recruitId) return <RecruitDetail key={recruitId} id={recruitId} onBack={() => go('recruiting')} />
  if (!data) return <div style={ui.page}><p style={error ? ui.error : ui.muted}>{error || 'Loading…'}</p></div>

  const open = (r) => go('recruiting', { recruit: r.id })
  const waiting = data.recruits.filter(needsCoach).length
  const tabs = [
    { value: 'review', label: waiting ? `Review (${waiting})` : 'Review' },
    { value: 'recruits', label: 'Recruits' },
    { value: 'prospects', label: 'Prospects' },
    { value: 'rules', label: 'My\u00a0rules' },
    { value: 'setup', label: 'Setup' },
  ]
  return (
    <div style={ui.page}>
      <h2 style={ui.heading}>Recruiting</h2>
      <Choice label="Part of recruiting" options={tabs} value={tab} onChange={(t) => { setTab(t); setError(null) }} />
      {error && <p style={ui.error} role="alert">{error}</p>}
      {reading && <p style={ui.muted} role="status">Reading new emails. Each one takes a minute or two.</p>}
      {tab === 'review' && <Review data={data} open={open} run={run} onSetup={() => setTab('setup')} />}
      {tab === 'recruits' && <RecruitList recruits={data.recruits} open={open} />}
      {tab === 'prospects' && <Prospects />}
      {tab === 'rules' && <RecruitingRules settings={data.settings} run={run} />}
      {tab === 'setup' && <RecruitingSetup data={data} run={run} />}
    </div>
  )
}

function Review({ data, open, run, onSetup }) {
  const replies = data.recruits.filter((r) => r.draft_status)
  const others = data.recruits.filter((r) => !r.draft_status && r.review_reasons.length > 0)
  const failed = data.inbox.filter((m) => m.status === 'failed')
  return (
    <>
      {data.settings.is_placeholder && data.recruits.length > 0 && (
        <p style={ui.muted}>These are judged on made-up standards. Enter your own under <strong>My rules</strong>.</p>
      )}
      {replies.length + others.length + failed.length === 0 && (
        <>
          <p style={ui.muted}>Nothing needs you right now.</p>
          {data.recruits.length === 0 && <button style={ui.linkBtn} onClick={onSetup}>Go to Setup to try it with sample emails</button>}
        </>
      )}
      {replies.length > 0 && <h3 style={ui.sectionTitle}>Replies to approve</h3>}
      {replies.map((r) => <RecruitRow key={r.id} recruit={r} onOpen={open} />)}
      {others.length > 0 && <h3 style={ui.sectionTitle}>Take a look</h3>}
      {others.map((r) => <RecruitRow key={r.id} recruit={r} onOpen={open} />)}
      {failed.length > 0 && <h3 style={ui.sectionTitle}>Emails it couldn't handle</h3>}
      {failed.map((m) => (
        <div key={m.id} style={ui.card}>
          <div style={ui.cardName}>{m.subject || 'No subject'}</div>
          <div style={ui.cardMeta}>{m.from_name || m.from_email}. {m.error}</div>
          <button style={ui.linkBtn} onClick={() => run(() => api(`/recruiting/emails/${m.id}/retry`, { method: 'POST' }))}>Try again</button>
          {' · '}
          <button style={ui.linkBtn} onClick={() => run(() => api(`/recruiting/emails/${m.id}`, { method: 'DELETE' }))}>I'll handle it</button>
        </div>
      ))}
    </>
  )
}

function RecruitList({ recruits, open }) {
  const [team, setTeam] = useState('all')
  const shown = recruits
    .filter((r) => team === 'all' || r.team === team)
    .sort((a, b) => FIT_ORDER.indexOf(a.fit) - FIT_ORDER.indexOf(b.fit) || a.full_name.localeCompare(b.full_name))
  const years = [...new Set(shown.map((r) => r.grad_year))].sort((a, b) => (a ?? 9999) - (b ?? 9999))
  return (
    <>
      <Choice label="Team" options={TEAM_FILTERS} value={team} onChange={setTeam} />
      {shown.length === 0 && <p style={ui.muted}>No recruits here yet.</p>}
      {years.map((year) => {
        const group = shown.filter((r) => r.grad_year === year)
        const good = group.filter((r) => r.fit === 'meets').length
        return (
          <section key={year ?? 'none'}>
            <h3 style={ui.sectionTitle}>{year ? `Class of ${year}` : 'No graduation year'}</h3>
            <p style={ui.muted}>{group.length} {group.length === 1 ? 'recruit' : 'recruits'}, {good} {good === 1 ? 'meets' : 'meet'} your standard</p>
            {group.map((r) => <RecruitRow key={r.id} recruit={r} onOpen={open} />)}
          </section>
        )
      })}
      {shown.length > 0 && <p style={ui.muted}>{FIT_ORDER.map((f) => `${FIT[f].label}: ${FIT[f].means}`).join('. ')}.</p>}
    </>
  )
}
