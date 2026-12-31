import { useState } from 'react'
import { api } from '../api.js'
import { shared } from '../ui.js'
import { dollars, useForm, useSaving } from './fundraiserUi.jsx'
import { showDate } from './recruitingUi.jsx'
import { Field, FormActions, ui } from './scheduleUi.jsx'

const JOBS = { read_email: 'Reading emails', draft_reply: 'Writing replies', check_online: 'Checking results online' }

// What is connected, the pause switch, and ways to try it before Outlook is.
export default function RecruitingSetup({ data, run }) {
  const { status } = data
  const { ai } = status
  const [pasting, setPasting] = useState(false)
  const [saving, once] = useSaving()
  const call = (path, options) => once(() => run(() => api(`/recruiting${path}`, options)))
  const ignored = data.inbox.filter((m) => m.status === 'ignored')
  const hasSamples = data.recruits.some((r) => r.is_sample)

  if (pasting) return <PasteEmail call={call} saving={saving} onDone={() => setPasting(false)} />
  return (
    <>
      <div style={ui.card}>
        <div style={ui.cardTop}><span style={ui.cardName}>AI</span><span style={ui.finish}>{ai.configured ? 'Connected' : 'Not connected'}</span></div>
        {ai.configured
          ? <div style={ui.cardMeta}>Reads emails and drafts replies.{!ai.can_search && " This one can't check results online."}</div>
          : <div style={ui.cardMeta}>{ai.problem} Until then, you type in the facts and replies start from a plain template.</div>}
        <div style={{ ...ui.cardMeta, marginTop: '0.4rem' }}><strong>{dollars(ai.spent)} of {dollars(ai.cap)}</strong> used this month, for all AI in the app.</div>
        {ai.jobs.map((j) => <div key={j.job} style={ui.cardMeta}>{JOBS[j.job] || j.job.replaceAll('_', ' ')}: {j.cost < 0.01 ? 'under 1 cent' : dollars(j.cost)}</div>)}
      </div>
      <div style={ui.card}>
        <div style={ui.cardTop}><span style={ui.cardName}>Outlook</span><span style={ui.finish}>{status.outlook ? 'Connected' : 'Waiting on IT'}</span></div>
        <div style={ui.cardMeta}>
          {status.outlook ? `Watches only your "${status.folder}" folder, every 5 minutes.` : 'Until it is connected, paste emails in below.'}
          {status.outlook && ` Answered emails move to "${status.done_folder}".`}
        </div>
        {status.filing_error && <p style={ui.error}>{status.filing_error}</p>}
      </div>
      {status.check_error && <p style={ui.error}>{status.check_error}</p>}
      <p style={ui.muted}>{status.paused ? 'Paused. Nothing is being read.' : status.checked_at ? `Last checked ${showDate(status.checked_at)}.` : "It hasn't run yet."}</p>

      <div style={ui.actions}>
        <button style={ui.secondaryBtn} disabled={saving || !(ai.configured || status.outlook) || status.paused} onClick={() => call('/check', { method: 'POST' })}>Check now</button>
        <button style={ui.secondaryBtn} disabled={saving} onClick={() => call('/pause', { method: 'POST', body: { paused: !status.paused } })}>
          {status.paused ? 'Start again' : 'Pause'}
        </button>
      </div>

      <h3 style={ui.sectionTitle}>Try it</h3>
      <button style={shared.secondary} onClick={() => setPasting(true)}>Paste in an email</button>
      <button style={shared.secondary} disabled={saving || !ai.configured} onClick={() => call('/samples', { method: 'POST' })}>
        {hasSamples ? 'Start the sample emails over' : 'Read 7 sample emails'}
      </button>
      {hasSamples && <button style={ui.dangerBtn} disabled={saving} onClick={() => call('/samples', { method: 'DELETE' })}>Remove the samples</button>}
      <p style={ui.muted}>The samples are made up. Replies to them never leave the app.</p>

      {ignored.length > 0 && (
        <>
          <h3 style={ui.sectionTitle}>Skipped as not recruiting</h3>
          <p style={ui.muted}>Only the sender and subject are kept. If one was a real recruit, paste it in.</p>
          {ignored.map((m) => (
            <div key={m.id} style={ui.card}>
              <div style={ui.cardName}>{m.subject || 'No subject'}</div>
              <div style={ui.cardMeta}>{m.from_name || m.from_email} · {showDate(m.sent_at)}</div>
              <button style={ui.linkBtn} disabled={saving} onClick={() => call(`/emails/${m.id}`, { method: 'DELETE' })}>Clear</button>
            </div>
          ))}
        </>
      )}
    </>
  )
}

function PasteEmail({ call, saving, onDone }) {
  const { form, bind } = useForm({ from_name: '', from_email: '', subject: '', body: '' })
  async function submit(e) {
    e.preventDefault()
    if (await call('/emails', { method: 'POST', body: form })) onDone()
  }
  return (
    <form onSubmit={submit}>
      <h3 style={ui.sectionTitle}>Paste in an email</h3>
      <div style={ui.pair}>
        <Field label="From"><input maxLength={200} {...bind('from_name')} placeholder="Their name" /></Field>
        <Field label="Their email"><input type="email" required maxLength={200} {...bind('from_email')} /></Field>
      </div>
      <Field label="Subject"><input maxLength={500} {...bind('subject')} /></Field>
      <Field label="Email"><textarea rows={12} required minLength={20} {...bind('body')} placeholder="Include anything useful from a resume too" /></Field>
      <FormActions saving={saving} saveLabel="Add it" onCancel={onDone} />
    </form>
  )
}
