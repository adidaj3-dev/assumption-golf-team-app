import { useRef, useState } from 'react'
import { firstOpenHole, formatToPar, newestFirst, playerStats, summarize } from '../golf.js'
import { makeBackup, parseBackup, update, useStore } from '../store.js'
import { Icon, Page, plural, shortDate } from '../ui.jsx'

const installed = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true
const isIPhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent)

function InstallSteps() {
  if (installed()) return null
  return (
    <div className="install">
      <strong>Put it on your home screen first</strong>
      {isIPhone() ? (
        <p>In Safari, tap Share, then Add to Home Screen, and open it from there. Rounds saved in Safari do not move to the home screen app on their own.</p>
      ) : (
        <p>In your browser's menu, tap Add to Home screen or Install app. It then opens like any other app and works without a signal.</p>
      )}
    </div>
  )
}

export function Welcome() {
  const [name, setName] = useState('')
  return (
    <main className="home">
      <header><h1>Your golf, all in one place</h1><p>Keep score, see your stats and practice with a purpose.</p></header>
      <InstallSteps />
      <form className="card" onSubmit={(e) => { e.preventDefault(); if (name.trim()) update(() => ({ name: name.trim() })) }}>
        <label>Your first name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} autoComplete="given-name" />
        </label>
        <button className="primary" disabled={!name.trim()}>Get started</button>
      </form>
      <Restore className="on-dark" label="I have a backup file" />
    </main>
  )
}

export function Home() {
  const { name, rounds } = useStore()
  const stats = playerStats(rounds)
  const open = newestFirst(rounds).find((r) => !r.completedAt)
  const last = newestFirst(rounds).find((r) => r.completedAt)
  const lead = stats.eighteen || stats.nine
  const facts = [
    lead && [lead.average, `${stats.eighteen ? '18' : '9'}-hole average`],
    stats.puttsPer18 != null && [stats.puttsPer18, 'Putts per 18'],
    stats.greensPct != null && [`${stats.greensPct}%`, 'Greens hit'],
  ].filter(Boolean)

  return (
    <main className="home">
      <header>
        <h1>{name}'s golf</h1>
        {facts.length > 0
          ? <dl className="home-facts">{facts.map(([value, label]) => <div key={label}><dd>{value}</dd><dt>{label}</dt></div>)}</dl>
          : <p>Play your first round and your numbers show up here.</p>}
      </header>

      {open && (
        <a className="band band-live" href={`#/play/${open.id}`}>
          <span className="band-text">
            <strong>Finish your round</strong>
            <small>{open.courseName}, {firstOpenHole(open) === -1 ? 'all holes entered' : `on hole ${firstOpenHole(open) + 1}`}</small>
          </span>
          <Icon name="arrow" />
        </a>
      )}
      <Band to="/start" icon="flag" title="Play a round" note="Score it hole by hole" />
      <Band to="/practice" icon="target" title="Practice" note="Scored tests and 74 drills with video" />
      {last && <Band to={`/round/${last.id}`} icon="list" title="Last round" note={`${last.courseName}, ${shortDate(last.startedAt)}`} end={formatToPar(summarize(last).toPar)} />}
    </main>
  )
}

function Band({ to, icon, title, note, end }) {
  return (
    <a className="band" href={`#${to}`}>
      <span className="band-icon"><Icon name={icon} size={26} /></span>
      <span className="band-text"><strong>{title}</strong><small>{note}</small></span>
      {end && <span className="row-end">{end}</span>}
      <Icon name="arrow" />
    </a>
  )
}

function Restore({ className = 'secondary', label }) {
  const store = useStore()
  const input = useRef(null)
  const [message, setMessage] = useState(null)

  async function onFile(e) {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    try {
      const data = parseBackup(await file.text())
      const summary = `${plural(data.rounds.length, 'round')} and ${plural(data.combines.length + data.drillLogs.length, 'practice result')}`
      if (store.name && !window.confirm(`Replace everything on this device with this backup? It has ${summary}.`)) return
      update(() => data)
      setMessage(`Restored ${summary}.`)
    } catch (err) {
      setMessage(err.message)
    }
  }

  return (
    <>
      <input ref={input} type="file" accept=".json,application/json" hidden onChange={onFile} />
      <button type="button" className={className} onClick={() => input.current.click()}>{label}</button>
      {message && <p className="message" role="status">{message}</p>}
    </>
  )
}

export function Settings() {
  const store = useStore()
  const [name, setName] = useState(store.name)
  const [message, setMessage] = useState(null)

  async function backUp() {
    setMessage(null)
    const fileName = `high-roller-backup-${new Date().toLocaleDateString('en-CA')}.json`
    const file = new File([makeBackup(store)], fileName, { type: 'application/json' })
    try {
      // The share sheet is the only dependable way to save a file from an
      // iPhone home screen app.
      if (isIPhone() && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] })
      } else {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(file)
        link.download = fileName
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 60000)
      }
      update(() => ({ backedUpAt: new Date().toISOString() }))
    } catch (err) {
      if (err.name !== 'AbortError') setMessage('The backup could not be saved. Try again.')
    }
  }

  return (
    <Page title="Settings">
      <InstallSteps />
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) { update(() => ({ name: name.trim() })); setMessage('Name saved.') } }}>
        <label>Your first name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} autoComplete="given-name" />
        </label>
        <button className="secondary" disabled={!name.trim() || name.trim() === store.name}>Save name</button>
      </form>

      <h2>Your data</h2>
      <p>Rounds and practice are kept only on this device. Save a backup now and then, and before you change phones. Your golf cannot be recovered without one.</p>
      <p className="muted">{store.backedUpAt ? `Last backup: ${shortDate(store.backedUpAt)}` : 'No backup saved yet.'}</p>
      <button className="primary" onClick={backUp}>Save a backup</button>
      <Restore label="Restore a backup" />
      {message && <p className="message" role="status">{message}</p>}
    </Page>
  )
}
