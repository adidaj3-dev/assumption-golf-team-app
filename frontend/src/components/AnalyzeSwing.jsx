import { useEffect, useRef, useState } from 'react'
import { ui } from './profileStyles.js'

const ANALYZER_URL = 'https://www.swingalysis.com/analyze'

// Gets one swing video into Swingalysis, a free analyzer that opens a video
// from your own device and has no way to receive one from another app. Two
// taps, not one: a phone only shows its share sheet right after a tap, and
// downloading the video first takes too long for that.
export default function AnalyzeSwing({ video }) {
  const [open, setOpen] = useState(false)
  const [file, setFile] = useState(null)
  const [percent, setPercent] = useState(0)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState(null)
  const download = useRef(null)

  useEffect(() => () => download.current?.abort(), [])

  async function prepare() {
    setOpen(true)
    setError(null)
    setPercent(0)
    download.current = new AbortController()
    try {
      setFile(await fetchVideo(video, download.current.signal, setPercent))
    } catch (err) {
      if (err.name !== 'AbortError') setError("The video couldn't be downloaded. Reload this page and try again.")
    }
  }

  async function save() {
    setError(null)
    try {
      if (navigator.canShare?.({ files: [file] }) && isTouchDevice()) {
        await navigator.share({ files: [file] })
      } else {
        downloadFile(file)
      }
      setSaved(true)
    } catch (err) {
      // AbortError is just the share sheet being closed.
      if (err.name !== 'AbortError') setError("The video couldn't be saved. Please try again.")
    }
  }

  function close() {
    download.current?.abort()
    setOpen(false)
    setFile(null)
    setSaved(false)
    setError(null)
  }

  if (!open) return <button style={ui.primaryBtn} onClick={prepare}>Analyze swing</button>

  return (
    <div>
      {!file && !error && <p style={ui.muted}>Getting the video ready… {percent}%</p>}
      {file && (
        <>
          <p style={{ ...ui.muted, marginBottom: '0.6rem' }}>
            Save the video to this device{isTouchDevice() ? ' (on iPhone, choose Save Video)' : ''}. Then open
            Swingalysis, tap Choose video and pick it.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
            <button style={saved ? ui.secondaryBtn : ui.primaryBtn} onClick={save}>1. Save video</button>
            <a
              href={ANALYZER_URL}
              target="_blank"
              rel="noreferrer"
              style={{ ...(saved ? ui.primaryBtn : ui.secondaryBtn), display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}
            >
              2. Open Swingalysis
            </a>
          </div>
        </>
      )}
      {error && <p style={ui.error}>{error}</p>}
      <button style={ui.textBtn} onClick={close}>Close</button>
    </div>
  )
}

// Laptops can share files too, but there a plain download is easier to find.
function isTouchDevice() {
  return window.matchMedia('(pointer: coarse)').matches
}

async function fetchVideo(video, signal, onPercent) {
  const res = await fetch(video.url, { signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const reader = res.body.getReader()
  const chunks = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    received += value.length
    onPercent(Math.min(100, Math.round((100 * received) / video.size_bytes)))
  }
  const extension = new URL(video.url).pathname.split('.').pop()
  const type = res.headers.get('Content-Type') || 'video/mp4'
  return new File(chunks, `swing-${video.created_at.slice(0, 10)}.${extension}`, { type })
}

function downloadFile(file) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60 * 1000)
}
