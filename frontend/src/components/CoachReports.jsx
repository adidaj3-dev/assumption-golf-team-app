import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { shared } from '../ui.js'
import { useSaving } from './fundraiserUi.jsx'
import { showDate } from './recruitingUi.jsx'
import { Field, ui } from './scheduleUi.jsx'

const KINDS = { men: "Men's team", women: "Women's team", recruiting: 'Recruiting', learning: 'What it has learned', answer: 'Your question' }

// Advice written by the AI from the numbers on the other tabs. Off until an AI is connected.
export default function CoachReports({ run }) {
  const [page, setPage] = useState(null)
  const [question, setQuestion] = useState('')
  const [saving, once] = useSaving()

  useEffect(() => { run(() => api('/assistant/reports')).then(setPage) }, [run])
  if (!page) return <p style={ui.muted}>Loading…</p>

  const write = async (path, body) => {
    const answer = await once(() => run(() => api(`/assistant/reports/${path}`, { method: 'POST', body })))
    if (answer) setPage(answer)
    return answer
  }
  async function ask(e) {
    e.preventDefault()
    if (await write('ask', { question })) setQuestion('')
  }

  return (
    <>
      {!page.connected && (
        <div style={ui.card}>
          <div style={ui.cardName}>No AI is connected yet</div>
          <div style={ui.cardMeta}>
            Written reports and questions turn on by themselves once there is one. Everything on the other tabs works without it.
          </div>
        </div>
      )}
      <form onSubmit={ask}>
        <Field label="Ask about your team or prospects">
          <textarea rows={3} minLength={3} maxLength={1000} required disabled={!page.connected} style={ui.input} value={question}
            onChange={(e) => setQuestion(e.target.value)} placeholder="Who should I work with before the spring season?" />
        </Field>
        <button style={shared.primary} disabled={saving || !page.connected}>{saving ? 'Thinking…' : 'Ask'}</button>
      </form>

      <h3 style={ui.sectionTitle}>Weekly reports</h3>
      <p style={ui.muted}>Written every Monday morning. You can also ask for one now, which costs a little each time.</p>
      <div style={ui.actions}>
        {['men', 'women', 'recruiting'].map((k) => (
          <button key={k} style={ui.secondaryBtn} disabled={saving || !page.connected} onClick={() => write(k)}>{{ men: 'Men', women: 'Women', recruiting: 'Recruiting' }[k]}</button>
        ))}
      </div>

      {page.reports.map((r) => (
        <article key={r.id} style={{ ...ui.card, marginTop: '1rem' }}>
          <div style={ui.cardName}>{r.question || KINDS[r.kind]}</div>
          <div style={ui.cardMeta}>{showDate(r.created_at)}</div>
          <p style={{ lineHeight: 1.5 }}>{r.summary}</p>
          {r.points.map((p) => <p key={p.title} style={{ lineHeight: 1.5 }}><strong>{p.title}.</strong> {p.detail}</p>)}
        </article>
      ))}
      <p style={ui.muted}>Players' names are never sent to the AI. It sees "Player 7", and the name is put back here.</p>
    </>
  )
}
