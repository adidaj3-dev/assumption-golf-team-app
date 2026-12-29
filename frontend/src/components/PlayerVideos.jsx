import { useCallback, useEffect, useState } from 'react'
import { colors } from '../theme.js'
import AnalyzeSwing from './AnalyzeSwing.jsx'
import { Note, NoteForm } from './PlayerNotes.jsx'
import { shortDate, ui } from './profileStyles.js'

const MB = 1024 * 1024
const mb = (bytes) => `${Math.max(1, Math.round(bytes / MB))} MB`

// Straight from the phone to storage. XMLHttpRequest because fetch can't
// report upload progress, and on a range's signal people need to see it move.
function uploadFile(url, file, type, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.setRequestHeader('Content-Type', type)
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((100 * e.loaded) / e.total))
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error("The video couldn't be saved. Please try again.")))
    xhr.onerror = () => reject(new Error('The upload was interrupted. Check your signal and try again.'))
    xhr.send(file)
  })
}

export default function PlayerVideos({ api, playerId, isCoach }) {
  const [data, setData] = useState(null)
  const [notes, setNotes] = useState([])
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    try {
      const [videos, allNotes] = await Promise.all([
        api(`/players/${playerId}/videos`),
        api(`/players/${playerId}/notes`),
      ])
      setData(videos)
      setNotes(allNotes)
      setError(null)
      api(`/players/${playerId}/inbox/read`, { method: 'POST' }).catch(() => {})
    } catch (err) {
      setError(err.message)
    }
  }, [api, playerId])

  useEffect(() => { load() }, [load])

  async function remove(video) {
    if (!window.confirm('Delete this video for good?')) return
    try {
      await api(`/videos/${video.id}`, { method: 'DELETE' })
      await load()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <>
      <div style={ui.card}>
        <h3 style={ui.h3}>Swing videos</h3>
        <p style={ui.muted}>Private. Only {isCoach ? 'you and this player' : 'you and Coach'} can see these.</p>
        {data && <Upload api={api} playerId={playerId} maxBytes={data.max_bytes} onDone={load} />}
        {!data && !error && <p style={ui.muted}>Loading…</p>}
        {error && <p style={ui.error}>{error}</p>}
        {data?.storage && (
          <p style={{ ...ui.muted, marginTop: '0.7rem' }}>
            Team video storage: {Math.round(data.storage.used_bytes / MB)} of {Math.round(data.storage.limit_bytes / MB)} MB used
          </p>
        )}
      </div>

      {data?.videos.length === 0 && <div style={ui.card}><p style={ui.muted}>No videos yet.</p></div>}
      {data?.videos.map((v) => (
        <div key={v.id} style={ui.card}>
          <video src={v.url} controls playsInline preload="metadata" style={styles.video} />
          <div style={styles.meta}>
            <span>{shortDate(v.created_at)} · {mb(v.size_bytes)}</span>
            <span style={styles.actions}>
              <a href={v.url} target="_blank" rel="noreferrer" style={styles.link}>Open full screen</a>
              <button style={ui.textBtn} onClick={() => remove(v)}>Delete</button>
            </span>
          </div>
          {v.description && <p style={styles.description}>{v.description}</p>}
          {isCoach && <div style={{ marginTop: '0.8rem' }}><AnalyzeSwing video={v} /></div>}
          {notes.filter((n) => n.video_id === v.id).reverse().map((n) => (
            <Note
              key={n.id}
              api={api}
              note={{ ...n, video_id: null }}
              onDeleted={(id) => setNotes((prev) => prev.filter((x) => x.id !== id))}
            />
          ))}
          <div style={{ marginTop: '0.8rem' }}>
            <NoteForm
              api={api}
              playerId={playerId}
              videoId={v.id}
              placeholder={isCoach ? 'What do you see in this swing?' : 'Reply about this swing'}
              onSaved={setNotes}
            />
          </div>
        </div>
      ))}
    </>
  )
}

function Upload({ api, playerId, maxBytes, onDone }) {
  const [file, setFile] = useState(null)
  const [description, setDescription] = useState('')
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)
  const tooBig = file && file.size > maxBytes

  async function upload() {
    setError(null)
    setProgress(0)
    const type = file.type || 'video/mp4' // some Android phones leave it blank
    try {
      const { id, upload_url } = await api(`/players/${playerId}/videos`, {
        method: 'POST',
        body: { file_name: file.name, content_type: type, size_bytes: file.size, description },
      })
      await uploadFile(upload_url, file, type, setProgress)
      await api(`/videos/${id}/complete`, { method: 'POST' })
      setFile(null)
      setDescription('')
      await onDone()
    } catch (err) {
      setError(err.message)
    } finally {
      setProgress(null)
    }
  }

  if (!file) {
    return (
      <>
        <label style={styles.pick}>
          Add a swing video
          <input
            type="file"
            accept="video/*"
            style={styles.hiddenInput}
            onChange={(e) => { setFile(e.target.files[0] || null); setError(null); e.target.value = '' }}
          />
        </label>
        <p style={ui.muted}>Up to {mb(maxBytes)}. Trim it to one or two swings first.</p>
      </>
    )
  }

  return (
    <div style={{ marginTop: '0.8rem' }}>
      <p style={{ margin: '0 0 0.5rem' }}><strong>{file.name}</strong> · {mb(file.size)}</p>
      {tooBig ? (
        <p style={ui.error}>
          This video is over the {mb(maxBytes)} limit. Trim it in your photos app to just the swing, then choose it again.
        </p>
      ) : (
        <textarea
          style={{ ...ui.input, minHeight: 70 }}
          placeholder="Club, ball flight, and what feels off"
          aria-label="Club, ball flight, and what feels off"
          maxLength={1000}
          value={description}
          disabled={progress != null}
          onChange={(e) => setDescription(e.target.value)}
        />
      )}
      {progress != null && (
        <>
          <div style={styles.track}><div style={{ ...styles.bar, width: `${progress}%` }} /></div>
          <p style={ui.muted}>Uploading {progress}%. Keep this screen open.</p>
        </>
      )}
      {progress == null && (
        <div style={{ display: 'flex', gap: '0.6rem', marginTop: '0.6rem' }}>
          {!tooBig && <button style={ui.primaryBtn} onClick={upload}>Upload</button>}
          <button style={ui.secondaryBtn} onClick={() => { setFile(null); setError(null) }}>
            {tooBig ? 'Choose another' : 'Cancel'}
          </button>
        </div>
      )}
      {error && <p style={ui.error}>{error}</p>}
    </div>
  )
}

const styles = {
  pick: { ...ui.primaryBtn, display: 'inline-block', margin: '0.9rem 0 0.5rem', cursor: 'pointer', position: 'relative' },
  hiddenInput: { position: 'absolute', inset: 0, opacity: 0, width: '100%', cursor: 'pointer' },
  video: { width: '100%', maxHeight: 480, borderRadius: '0.8rem', background: colors.black, display: 'block' },
  meta: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap',
    fontSize: '0.82rem', color: colors.textMuted, marginTop: '0.5rem',
  },
  actions: { display: 'flex', gap: '1rem', alignItems: 'center' },
  link: { color: colors.primary, fontWeight: 600 },
  description: { margin: '0.4rem 0 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  track: { height: 8, borderRadius: 4, background: colors.grayLight, overflow: 'hidden', margin: '0.6rem 0 0.3rem' },
  bar: { height: '100%', background: colors.primary },
}
