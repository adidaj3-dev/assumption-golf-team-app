import { useCallback, useEffect, useRef, useState } from 'react'
import { markRead, server, useStore } from '../store.js'
import { Choices, Page, Tabs } from '../ui.jsx'

const SECTIONS = [['/messages', 'Messages'], ['/videos', 'Swing videos']]
const MB = 1024 * 1024
const mb = (bytes) => `${Math.max(1, Math.round(bytes / MB))} MB`
const when = (iso) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const otherSide = ({ role, name }) => (role === 'coach' ? name.split(' ')[0] || 'the player' : 'your coach')

// Keeps a list fresh while its screen is open.
function useLive(action) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const refresh = useCallback(async () => {
    try {
      setData(await server(action))
      setError(null)
    } catch (err) {
      setError(err.message)
    }
  }, [action])
  useEffect(() => {
    refresh()
    const timer = setInterval(() => { if (!document.hidden) refresh() }, 20000)
    return () => clearInterval(timer)
  }, [refresh])
  return { data, setData, error, setError }
}

function Composer({ label, videoId, onSent }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function send(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      onSent(await server('messages.send', { body: text, videoId }))
      setText('')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="composer" onSubmit={send}>
      <textarea aria-label={label} placeholder={label} rows={2} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
      <button className="primary" disabled={busy || !text.trim()}>{busy ? 'Sending' : 'Send'}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}

function Bubble({ message, onChange }) {
  const { role, name } = useStore()
  const mine = message.author === role
  const [error, setError] = useState(null)

  async function erase() {
    if (!window.confirm('Delete this message for both of you?')) return
    try {
      onChange(await server('messages.delete', { id: message.id }))
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className={mine ? 'bubble mine' : 'bubble'}>
      <p>{message.body}</p>
      <small>{mine ? 'You' : role === 'coach' ? otherSide({ role, name }) : 'Coach'}, {when(message.created_at)}{mine && <button className="text" onClick={erase}>Delete</button>}</small>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

export function Messages() {
  const { role, name } = useStore()
  const { data, setData, error } = useLive('messages.list')
  const count = data?.messages.length

  useEffect(() => {
    if (count == null) return
    markRead()
    window.scrollTo(0, document.documentElement.scrollHeight)
  }, [count])

  return (
    <Page title="Messages">
      <Tabs items={SECTIONS} current="/messages" />
      {error && <p className="error" role="alert">{error}</p>}
      {!data && !error && <p className="muted">Loading</p>}
      {count === 0 && <p>Private between you and {otherSide({ role, name })}. Say hello.</p>}
      {data?.messages.map((m) => (
        <div key={m.id}>
          {m.video_id && <a className="about" href="#/videos">About a swing video</a>}
          <Bubble message={m} onChange={setData} />
        </div>
      ))}
      <div className="composer-bar"><Composer label={`Message ${otherSide({ role, name })}`} onSent={setData} /></div>
    </Page>
  )
}

export function Videos() {
  const { role, name } = useStore()
  const { data, setData, error, setError } = useLive('videos.list')
  const talk = useLive('messages.list')

  async function erase(id) {
    if (!window.confirm('Delete this video for good?')) return
    try {
      setData(await server('videos.delete', { id }))
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <Page title="Swing videos">
      <Tabs items={SECTIONS} current="/videos" />
      {data && <Upload maxFile={data.maxFile} onDone={setData} />}
      {error && <p className="error" role="alert">{error}</p>}
      {!data && !error && <p className="muted">Loading</p>}
      {data && <p className="muted">Private between you and {otherSide({ role, name })}. {data.used ? `${mb(data.used)} of ${mb(data.limit)} used.` : `Room for ${mb(data.limit)} of video.`}</p>}
      {data?.videos.map((v) => (
        <article className="clip" key={v.id}>
          <Clip video={v} />
          {v.description && <p>{v.description}</p>}
          <p className="muted">{v.by === role ? 'You' : role === 'coach' ? otherSide({ role, name }) : 'Coach'}, {when(v.createdAt)}
            {(role === 'player' || v.by === role) && <button className="text" onClick={() => erase(v.id)}>Delete</button>}
          </p>
          {talk.data?.messages.filter((m) => m.video_id === v.id).map((m) => <Bubble key={m.id} message={m} onChange={talk.setData} />)}
          <Composer label="Comment on this swing" videoId={v.id} onSent={talk.setData} />
        </article>
      ))}
    </Page>
  )
}

function Clip({ video }) {
  const player = useRef(null)
  const [speed, setSpeed] = useState(1)
  // A new link comes with every refresh. Keep the first, or playback restarts.
  const [url, setUrl] = useState(video.url)

  return (
    <>
      <video
        ref={player} src={url} controls playsInline loop preload="metadata" onPlay={(e) => { e.target.playbackRate = speed }}
        onError={() => { if (url !== video.url) setUrl(video.url) }}
      />
      <Choices
        label="Playback speed" value={speed} options={[[1, 'Full speed'], [0.5, '1/2'], [0.25, '1/4']]}
        onChange={(s) => { setSpeed(s); player.current.playbackRate = s }}
      />
    </>
  )
}

// Straight from the phone to storage. XMLHttpRequest, because fetch cannot
// report upload progress.
function sendFile(url, file, type, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.setRequestHeader('Content-Type', type)
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((100 * e.loaded) / e.total))
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error('The video could not be saved. Please try again.')))
    xhr.onerror = () => reject(new Error('The upload was interrupted. Check your signal and try again.'))
    xhr.send(file)
  })
}

function Upload({ maxFile, onDone }) {
  const [file, setFile] = useState(null)
  const [description, setDescription] = useState('')
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)
  const tooBig = file && file.size > maxFile

  async function upload() {
    setError(null)
    setProgress(0)
    const type = file.type || 'video/mp4' // some Android phones leave it blank
    try {
      const { id, uploadUrl } = await server('videos.start', { type, size: file.size, description })
      await sendFile(uploadUrl, file, type, setProgress)
      onDone(await server('videos.finish', { id }))
      setFile(null)
      setDescription('')
    } catch (err) {
      setError(err.message)
    } finally {
      setProgress(null)
    }
  }

  if (!file) {
    return (
      <label className="primary pick">Add a swing video
        <input type="file" accept="video/*" onChange={(e) => { setFile(e.target.files[0] || null); setError(null); e.target.value = '' }} />
      </label>
    )
  }
  return (
    <div className="upload">
      <p><strong>{file.name}</strong>, {mb(file.size)}</p>
      {tooBig
        ? <p className="error" role="alert">Videos can be up to {mb(maxFile)}. Trim it in your photos app to just the swing, then choose it again.</p>
        : <textarea aria-label="About this swing" placeholder="Club, ball flight, and what feels off" rows={2} maxLength={1000} value={description} disabled={progress != null} onChange={(e) => setDescription(e.target.value)} />}
      {progress != null ? (
        <><progress max="100" value={progress} aria-label="Upload" /><p className="muted">Uploading, {progress}%. Keep this screen open.</p></>
      ) : (
        <>
          {!tooBig && <button className="primary" onClick={upload}>Upload</button>}
          <button className="secondary" onClick={() => setFile(null)}>{tooBig ? 'Choose another' : 'Cancel'}</button>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
