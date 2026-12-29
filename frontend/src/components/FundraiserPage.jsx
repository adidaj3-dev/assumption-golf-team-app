import { useState } from 'react'
import { formatDay } from '../scheduleApi.js'
import { shared } from '../ui.js'
import { Check, dollars, useForm, useSaving } from './fundraiserUi.jsx'
import { Field, ui } from './scheduleUi.jsx'

const STATUS = {
  draft: 'Not public. Only people with the preview link can open it.',
  live: 'Live. Anyone with the link can open it and give.',
  closed: 'Closed. The page still opens, with the donate buttons gone.',
}

// Where the page stands, its links, and the words on it.
export default function FundraiserPage({ data, send }) {
  const [saving, run] = useSaving()
  const post = (path, method = 'POST', body) => run(() => send(path, { method, body }))
  const setStatus = (status, question) => window.confirm(question) && post('/status', 'POST', { status })
  const draft = data.status === 'draft'

  return (
    <>
      <p style={ui.muted}>
        <strong>{dollars(data.totals.raised)}</strong> raised by both teams together, and <strong>{dollars(data.totals.still_owed)}</strong> more pledged.
      </p>
      <p style={ui.muted}>{STATUS[data.status]}</p>
      <PageLink data={data} />

      {draft && (
        <>
          <h3 style={ui.sectionTitle}>Before it goes live</h3>
          {data.before_live.length > 0
            ? <ul style={{ margin: '0 0 0.75rem', paddingLeft: '1.2rem', lineHeight: 1.6 }}>{data.before_live.map((step) => <li key={step}>{step}</li>)}</ul>
            : <p style={ui.muted}>Everything is ready.</p>}
          <Check
            label="Athletics has approved this page" checked={data.approved_by_athletics}
            onChange={(approved_by_athletics) => post('', 'PATCH', { approved_by_athletics })}
          />
          <div style={ui.actions}>
            <button
              style={ui.primaryBtn} disabled={saving || data.before_live.length > 0}
              onClick={() => setStatus('live', 'Open the page to everyone?')}
            >
              Go live
            </button>
            {data.has_sample
              ? <button style={ui.secondaryBtn} disabled={saving} onClick={() => post('/sample', 'DELETE')}>Clear sample numbers</button>
              : !data.donations.length && !data.pledges.length && !data.birdies.length && (
                <button style={ui.secondaryBtn} disabled={saving} onClick={() => post('/sample')}>Show sample numbers</button>
              )}
          </div>
        </>
      )}
      {data.status === 'live' && (
        <div style={ui.actions}>
          <button style={ui.secondaryBtn} disabled={saving} onClick={() => setStatus('closed', 'End the fundraiser? The donate buttons will go away.')}>End fundraiser</button>
          <button style={ui.secondaryBtn} disabled={saving} onClick={() => setStatus('draft', 'Take the page down? Links people already have will stop working.')}>Take page down</button>
        </div>
      )}
      {data.status === 'closed' && (
        <div style={ui.actions}>
          <button style={ui.secondaryBtn} disabled={saving} onClick={() => setStatus('live', 'Open it for giving again?')}>Open it again</button>
        </div>
      )}

      <Words data={data} send={send} />
    </>
  )
}

function PageLink({ data }) {
  const [copied, setCopied] = useState(false)
  const draft = data.status === 'draft'
  const link = `${window.location.origin}/give/${data.slug}${draft ? `?preview=${data.preview_key}` : ''}`

  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
    } catch {
      window.prompt('Copy this link:', link)
    }
  }
  return (
    <div style={ui.actions}>
      <a href={link} target="_blank" rel="noreferrer" style={{ ...ui.primaryBtn, display: 'grid', placeItems: 'center', textDecoration: 'none' }}>
        {draft ? 'Open preview' : 'Open page'}
      </a>
      <button style={ui.secondaryBtn} onClick={copy}>{copied ? 'Copied' : draft ? 'Copy preview link' : 'Copy link'}</button>
    </div>
  )
}

const LONG_FIELDS = [
  ['mottos', 'Mottos at the top', 'One per line.'],
  ['story', 'Story', 'Each line is its own paragraph.'],
  ['funds', 'What a gift pays for', 'One per line.'],
  ['results', 'Results', 'One per line.'],
  ['schedule', 'Spring schedule', 'One per line.'],
  ['sponsor_levels', 'Sponsor levels', 'One per line: name | amount | what they get'],
  ['sponsors', 'Sponsors to thank', 'One per line. They show on the page as you type them.'],
]

function Words({ data, send }) {
  const { form, set, bind } = useForm({
    title: data.title, tagline: data.tagline || '', deadline: data.deadline || '', giving_url: data.giving_url || '',
    giving_param: data.giving_param || '', sponsor_email: data.sponsor_email || '', birdie_challenge: data.birdie_challenge,
    ...Object.fromEntries(LONG_FIELDS.map(([field]) => [field, data[field] || ''])),
  })
  const [saving, run] = useSaving()
  const [saved, setSaved] = useState(false)

  async function submit(e) {
    e.preventDefault()
    const answer = await run(() => send('', { method: 'PATCH', body: { ...form, deadline: form.deadline || null } }))
    setSaved(!!answer)
  }

  return (
    <form onSubmit={submit} onChange={() => setSaved(false)}>
      <h3 style={ui.sectionTitle}>What the page says</h3>
      <Field label="Assumption's official giving link"><input type="url" placeholder="https://" {...bind('giving_url')} /></Field>
      <Field label="Name of its comment setting (optional)"><input maxLength={80} {...bind('giving_param')} /></Field>
      <p style={ui.muted}>
        Only if Advancement says their form can fill in a comment from the link. Donors are told what to type either way.
      </p>
      <Field label="Deadline"><input type="date" {...bind('deadline')} /></Field>
      {data.deadline && <p style={ui.muted}>The page counts down to {formatDay(data.deadline)}.</p>}
      <Field label="Fundraiser name"><input required maxLength={120} {...bind('title')} /></Field>
      <p style={ui.muted}>Change it here and it changes everywhere on the page. Links already sent keep working.</p>
      <Field label="Line under the name"><input maxLength={120} {...bind('tagline')} /></Field>
      {LONG_FIELDS.map(([field, label, hint]) => (
        <Field key={field} label={label}>
          <span style={{ ...ui.muted, display: 'block', margin: '0 0 0.3rem' }}>{hint}</span>
          <textarea rows={5} maxLength={4000} {...bind(field)} />
        </Field>
      ))}
      <Field label="Email for sponsors and birdie pledges"><input type="email" {...bind('sponsor_email')} /></Field>
      <Check label="Show the Birdie Pledge Challenge" checked={form.birdie_challenge} onChange={(birdie_challenge) => { set({ birdie_challenge }); setSaved(false) }} />
      <button style={shared.primary} disabled={saving}>{saving ? 'Saving…' : 'Save page'}</button>
      {saved && <p style={shared.success} role="status">Saved</p>}
    </form>
  )
}
