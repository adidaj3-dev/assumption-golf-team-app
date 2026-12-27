import { useEffect, useState } from 'react'
import { colors } from '../theme.js'
import { shortDate, ui } from './profileStyles.js'

export function NoteForm({ api, playerId, videoId, placeholder, onSaved }) {
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  async function save(e) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      onSaved(await api(`/players/${playerId}/notes`, { method: 'POST', body: { body: text, video_id: videoId } }))
      setText('')
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save}>
      <textarea
        style={{ ...ui.input, minHeight: videoId ? 60 : 90, resize: 'vertical' }}
        placeholder={placeholder}
        aria-label={placeholder}
        maxLength={4000}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button style={{ ...ui.primaryBtn, marginTop: '0.4rem' }} disabled={saving || !text.trim()}>
        {saving ? 'Sending…' : 'Send'}
      </button>
      {error && <p style={ui.error}>{error}</p>}
    </form>
  )
}

export function Note({ api, note, onDeleted }) {
  const [error, setError] = useState(null)

  async function remove() {
    if (!window.confirm('Delete this note?')) return
    try {
      await api(`/notes/${note.id}`, { method: 'DELETE' })
      onDeleted(note.id)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div style={{ ...styles.note, ...(note.from_coach ? styles.coachNote : {}) }}>
      <div style={styles.meta}>
        <strong>{note.from_coach ? 'Coach' : note.author_name}</strong> · {shortDate(note.created_at)}
        {note.video_id && ' · about a swing video'}
      </div>
      <div style={styles.body}>{note.body}</div>
      {note.can_delete && <button style={ui.textBtn} onClick={remove}>Delete</button>}
      {error && <p style={ui.error}>{error}</p>}
    </div>
  )
}

export default function PlayerNotes({ api, playerId, isCoach }) {
  const [notes, setNotes] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    api(`/players/${playerId}/notes`)
      .then((n) => {
        setNotes(n)
        api(`/players/${playerId}/inbox/read`, { method: 'POST' }).catch(() => {})
      })
      .catch((err) => setError(err.message))
  }, [api, playerId])

  return (
    <div style={ui.card}>
      <h3 style={ui.h3}>Notes</h3>
      <p style={{ ...ui.muted, marginBottom: '0.7rem' }}>
        Private. Only {isCoach ? 'you and this player' : 'you and Coach'} can see these.
      </p>
      <NoteForm
        api={api}
        playerId={playerId}
        placeholder={isCoach ? 'Write a note to this player' : 'Write a note to Coach'}
        onSaved={setNotes}
      />
      {error && <p style={ui.error}>{error}</p>}
      {!notes && !error && <p style={ui.muted}>Loading…</p>}
      {notes?.length === 0 && <p style={{ ...ui.muted, marginTop: '0.9rem' }}>No notes yet.</p>}
      {notes?.map((n) => (
        <Note key={n.id} api={api} note={n} onDeleted={(id) => setNotes((prev) => prev.filter((x) => x.id !== id))} />
      ))}
    </div>
  )
}

const styles = {
  note: { marginTop: '0.8rem', padding: '0.8rem', borderRadius: '0.8rem', background: colors.grayLight },
  coachNote: { borderLeft: `4px solid ${colors.primary}` },
  meta: { fontSize: '0.78rem', color: colors.textMuted, marginBottom: '0.3rem' },
  body: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
}
