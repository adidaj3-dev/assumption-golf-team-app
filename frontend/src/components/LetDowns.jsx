import { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import { shared } from '../ui.js'
import { Check } from './fundraiserUi.jsx'
import { ui } from './scheduleUi.jsx'

// Kind "not a match" replies, approved together. Every word that would go out
// is on this page, and each reply is sent as the coach sees it here.
export default function LetDowns({ onBack, onOpen }) {
  const [replies, setReplies] = useState(null)
  const [skipped, setSkipped] = useState([])
  const [progress, setProgress] = useState(null)      // "Sending 3 of 12", while it runs
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const stopped = useRef(false)

  useEffect(() => {
    stopped.current = false
    api('/recruiting/let-downs').then(setReplies).catch((err) => setError(err.message))
    return () => { stopped.current = true }       // leaving the page stops after the one being sent
  }, [])

  const chosen = (replies || []).filter((r) => r.can_send && !skipped.includes(r.id))
  const edit = (id, body) => setReplies((all) => all.map((r) => (r.id === id ? { ...r, body } : r)))

  async function sendAll() {
    if (progress) return
    setResult(null)
    setError(null)
    let sent = 0
    const problems = []
    for (const [i, r] of chosen.entries()) {
      if (stopped.current) return
      setProgress(`Sending ${i + 1} of ${chosen.length}…`)
      try {
        await api(`/recruiting/drafts/${r.id}/send`, { method: 'POST', body: { body: r.body } })
        sent += 1
      } catch (err) {
        problems.push(`${r.name}: ${err.message}`)
        if (problems.length === 3) {
          problems.push('Stopped there. The rest are still waiting.')
          break
        }
      }
    }
    setProgress(null)
    setResult(`${sent} ${sent === 1 ? 'reply' : 'replies'} sent.`)
    setError(problems.join(' ') || null)
    window.scrollTo(0, 0)
    api('/recruiting/let-downs').then(setReplies).catch(() => {})
  }

  return (
    <>
      <button style={shared.back} disabled={Boolean(progress)} onClick={onBack}>Back to the list</button>
      <h3 style={ui.sectionTitle}>Easy let-downs</h3>
      {result && <p style={shared.success} role="status">{result}</p>}
      {error && <p style={ui.error} role="alert">{error}</p>}
      {!replies && !error && <p style={ui.muted}>Loading…</p>}
      {replies?.length === 0 && <p style={ui.muted}>None waiting.</p>}
      {replies?.length > 0 && (
        <>
          <p style={ui.muted}>
            These golfers are below your standards. Read the replies, untick any you want to handle yourself, and send the
            rest together. Anyone with something odd in their email isn't here. They're in the normal list.
          </p>
          {replies.map((r) => (
            <div key={r.id} style={ui.card}>
              {r.can_send
                ? <Check label={`${r.name}${r.is_sample ? ' (sample)' : ''}`} checked={!skipped.includes(r.id)}
                    onChange={(on) => setSkipped((s) => (on ? s.filter((id) => id !== r.id) : [...s, r.id]))} />
                : <div style={ui.cardName}>{r.name}</div>}
              <div style={ui.cardMeta}>{r.fit_reasons.join('. ')}</div>
              {r.questions.length > 0 && <div style={ui.cardMeta}>They ask: {r.questions.join(' ')}</div>}
              <div style={ui.cardMeta}>To {r.to}</div>
              <textarea aria-label={`Reply to ${r.name}`} rows={9} maxLength={10000} value={r.body} disabled={Boolean(progress)}
                onChange={(e) => edit(r.id, e.target.value)} style={{ ...ui.input, marginTop: '0.6rem', lineHeight: 1.5, resize: 'vertical' }} />
              {!r.can_send && <p style={ui.muted}>Outlook isn't connected for this one, so open it to copy the reply.</p>}
              <button style={ui.linkBtn} disabled={Boolean(progress)} onClick={() => onOpen({ id: r.recruit_id })}>Open {r.name}</button>
            </div>
          ))}
          <button style={shared.primary} disabled={Boolean(progress) || chosen.length === 0 || chosen.some((r) => !r.body.trim())} onClick={sendAll}>
            {progress || `Send ${chosen.length} ${chosen.length === 1 ? 'reply' : 'replies'}`}
          </button>
        </>
      )}
    </>
  )
}
