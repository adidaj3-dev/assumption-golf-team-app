import { useCallback, useEffect, useState } from 'react'
import { api } from '../api.js'
import { shared } from '../ui.js'
import { useSaving } from './fundraiserUi.jsx'
import FactsForm from './RecruitFactsForm.jsx'
import { Fit, showDate, showHandicap, STAGES, TEAM } from './recruitingUi.jsx'
import { Field, ui } from './scheduleUi.jsx'

const CHECK = { confirmed: 'Confirmed', different: 'Different', not_found: 'Not found' }

// One recruit: the reply to approve, what to look at, the facts, and every email.
export default function RecruitDetail({ id, onBack }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [editing, setEditing] = useState(false)

  // Saves something and shows the refreshed recruit. Returns null if it failed.
  const send = useCallback(async (path, options) => {
    setError(null)
    try {
      const answer = await api(`/recruiting${path}`, options)
      if (answer?.messages) setData(answer)
      return answer
    } catch (err) {
      setError(err.message)
      window.scrollTo(0, 0)
      return null
    }
  }, [])
  useEffect(() => { send(`/recruits/${id}`) }, [id, send])

  async function remove() {
    if (window.confirm(`Delete ${data.full_name}, with every email and note kept here? This can't be undone.`)
      && await send(`/recruits/${id}`, { method: 'DELETE' })) onBack()
  }

  return (
    <div style={ui.page}>
      <button style={shared.back} onClick={onBack}>Back to recruiting</button>
      {error && <p style={ui.error} role="alert">{error}</p>}
      {!data && !error && <p style={ui.muted}>Loading…</p>}
      {data && (
        <>
          <div style={{ ...shared.row, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
            <h2 style={{ margin: 0 }}>{data.full_name}</h2><Fit value={data.fit} />
          </div>
          {data.is_sample && <p style={ui.muted}>This is a made-up recruit. A reply to them never leaves the app.</p>}
          {data.summary && <p style={shared.lead}>{data.summary}</p>}
          <ul style={{ ...ui.muted, paddingLeft: '1.2rem' }}>{data.fit_reasons.map((r) => <li key={r}>{r}</li>)}</ul>

          {data.review_reasons.length > 0 && (
            <>
              <h3 style={ui.sectionTitle}>Look at this</h3>
              <ul style={{ paddingLeft: '1.2rem', lineHeight: 1.5 }}>{data.review_reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
              <button style={shared.small} onClick={() => send(`/recruits/${id}/reviewed`, { method: 'POST' })}>Clear these</button>
            </>
          )}

          <Reply key={`${data.draft?.id} ${data.draft?.status}`} recruit={data} send={send} />
          {editing
            ? (
              <FactsForm recruit={data} title="Change facts" note="What you change here stays, even if a later email says something else."
                onCancel={() => setEditing(false)}
                onSave={async (body) => { if (await send(`/recruits/${id}`, { method: 'PATCH', body })) setEditing(false) }} />
            )
            : <Facts recruit={data} onEdit={() => setEditing(true)} />}
          <Checks recruit={data} send={send} />

          {data.messages.length > 0 && <h3 style={ui.sectionTitle}>Emails</h3>}
          {[...data.messages].reverse().map((m) => (
            <details key={m.id} style={shared.row}>
              <summary style={{ cursor: 'pointer' }}>
                <strong>{m.direction === 'out' ? 'You' : m.from_name || m.from_email}</strong> · {showDate(m.sent_at)}
                <br />{m.subject}
              </summary>
              <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.5 }}>{m.body}</p>
              {m.attachments.length > 0 && <p style={ui.cardMeta}>Attached: {m.attachments.join(', ')}</p>}
            </details>
          ))}
          <button style={ui.dangerBtn} onClick={remove}>Delete this recruit</button>
        </>
      )}
    </div>
  )
}

function Reply({ recruit, send }) {
  const { draft } = recruit
  const [body, setBody] = useState(draft?.body || '')
  const [note, setNote] = useState('')
  const [copied, setCopied] = useState(false)
  const [saving, run] = useSaving()
  const act = (name, options = {}) => run(() => send(`/drafts/${draft.id}/${name}`, { method: 'POST', ...options }))
  const rewrite = () => run(() => send(`/recruits/${recruit.id}/draft`, { method: 'POST', body: { note } }))

  if (draft?.status === 'sending') {
    return <p style={ui.muted}>A reply is being sent. If this doesn't change in 20 minutes, look in Outlook's Sent Items.</p>
  }
  if (draft?.status === 'unsure') {
    return (
      <>
        <h3 style={ui.sectionTitle}>Was this reply sent?</h3>
        <p style={ui.error}>Outlook didn't confirm it. Look in your Sent Items for an email to {draft.to}.</p>
        <div style={ui.actions}>
          <button style={ui.primaryBtn} disabled={saving} onClick={() => act('sent-by-hand', { body: { body } })}>It was sent</button>
          <button style={ui.secondaryBtn} disabled={saving} onClick={() => act('not-sent')}>It wasn't</button>
        </div>
      </>
    )
  }

  const rewriteForm = (
    <details style={{ marginTop: '1rem' }}>
      <summary style={{ cursor: 'pointer', fontWeight: 650 }}>{draft ? 'Have it written again' : 'Draft a reply'}</summary>
      {recruit.ai ? (
        <Field label="Tell it what to change or say (optional)">
          <textarea rows={2} maxLength={2000} style={ui.input} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="Ask about their spring schedule, and keep it shorter" />
        </Field>
      ) : <p style={ui.muted}>No AI is connected, so this starts you off with a plain reply to edit.</p>}
      <button style={{ ...shared.small, marginTop: '0.6rem' }} disabled={saving} onClick={rewrite}>{saving ? 'Working…' : 'Write it'}</button>
    </details>
  )
  if (!draft) return recruit.messages.some((m) => m.direction === 'in') ? rewriteForm : null

  const canSend = recruit.is_sample || draft.by_outlook
  async function copy() {
    await navigator.clipboard.writeText(body)
    setCopied(true)
  }
  return (
    <>
      <h3 style={ui.sectionTitle}>Reply to approve</h3>
      <p style={ui.muted}>To {draft.to}<br />{draft.subject}</p>
      {draft.warnings.length > 0 && (
        <p style={ui.error}>Read this one closely. It uses words that could sound like a promise: {draft.warnings.join(', ')}.</p>
      )}
      <textarea aria-label="Reply" rows={14} maxLength={10000} value={body} onChange={(e) => setBody(e.target.value)}
        style={{ ...ui.input, lineHeight: 1.5, resize: 'vertical' }} />
      <div style={ui.actions}>
        {canSend ? (
          <button style={ui.primaryBtn} disabled={saving || !body.trim()} onClick={() => act('send', { body: { body } })}>
            {saving ? 'Working…' : recruit.is_sample ? 'Pretend to send' : 'Send'}
          </button>
        ) : <button style={ui.primaryBtn} onClick={copy}>{copied ? 'Copied' : 'Copy the reply'}</button>}
        <button style={ui.secondaryBtn} disabled={saving} onClick={() => act('discard')}>Don't reply</button>
      </div>
      {!canSend && (
        <>
          <p style={ui.muted}>Outlook isn't connected for this email. Copy the reply, send it from Outlook, then mark it here.</p>
          <button style={ui.linkBtn} disabled={saving} onClick={() => act('sent-by-hand', { body: { body } })}>I sent it</button>
        </>
      )}
      {rewriteForm}
    </>
  )
}

function Facts({ recruit: r, onEdit }) {
  const rows = [
    ['Stage', STAGES.find((s) => s.value === r.stage).label],
    ['Team', TEAM[r.team]], ['Class of', r.grad_year], ['Scoring average', r.scoring_average],
    ['Handicap', r.handicap != null && showHandicap(r.handicap)],
    ['GPA', r.gpa != null && `${r.gpa}${r.gpa_scale ? ` out of ${r.gpa_scale}` : ''}`], ['Test scores', r.test_scores],
    ['Major', r.intended_major], ['High school', r.high_school], ['Hometown', r.hometown], ['College now', r.current_college],
    ['Email', r.email], ['Phone', r.phone], ['My notes', r.coach_notes],
  ].filter(([, value]) => value || value === 0)
  return (
    <>
      <h3 style={ui.sectionTitle}>Facts</h3>
      <dl style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '0.35rem 1rem', margin: '0 0 0.75rem' }}>
        {rows.map(([label, value]) => (
          <div key={label} style={{ display: 'contents' }}>
            <dt style={ui.cardMeta}>{label}</dt>
            <dd style={{ margin: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{value}</dd>
          </div>
        ))}
      </dl>
      {r.links.map((url) => (
        <p key={url} style={{ margin: '0.3rem 0', overflowWrap: 'anywhere' }}><a href={url} target="_blank" rel="noopener noreferrer">{url}</a></p>
      ))}
      <button style={shared.small} onClick={onEdit}>Change facts, stage or notes</button>
    </>
  )
}

function Checks({ recruit: r, send }) {
  const [saving, run] = useSaving()
  if (r.results.length + r.rankings.length === 0) return null
  return (
    <>
      <h3 style={ui.sectionTitle}>Results they gave</h3>
      {r.results.map((t, i) => (
        <div key={i} style={ui.card}>
          <div style={ui.cardName}>{t.tournament}</div>
          <div style={ui.cardMeta}>{[t.date, t.scores, t.finish].filter(Boolean).join(' · ')}</div>
        </div>
      ))}
      {r.rankings.map((k) => <p key={k.source} style={{ margin: '0.3rem 0' }}>{k.source}: {k.rank}</p>)}
      {r.can_check_online && (
        <button style={shared.small} disabled={saving} onClick={() => run(() => send(`/recruits/${r.id}/check-online`, { method: 'POST' }))}>
          {saving ? 'Searching. This can take two minutes…' : r.checks.length > 0 ? 'Check online again' : 'Check these online'}
        </button>
      )}
      {r.checks.length > 0 && (
        <>
          <h3 style={ui.sectionTitle}>What public pages say</h3>
          <p style={ui.muted}>Checked {showDate(r.checked_at)}. "Not found" is common and doesn't mean it's untrue.</p>
          {r.checks.map((c, i) => (
            <div key={i} style={ui.card}>
              <div style={ui.cardTop}><span style={ui.cardName}>{c.claim}</span><span style={ui.finish}>{CHECK[c.status]}</span></div>
              <div style={ui.cardMeta}>{c.found}{c.same_person && ` Same golfer because: ${c.same_person}`}</div>
              {c.source_url && <a href={c.source_url} target="_blank" rel="noopener noreferrer">See the page</a>}
            </div>
          ))}
        </>
      )}
    </>
  )
}
