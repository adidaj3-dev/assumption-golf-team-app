import { useState } from 'react'
import theme from '@theme'
import { firstOpenHole, newestFirst, playerStats, summarize, TRACKERS } from '../golf.js'
import { formatIndex } from '../handicap.js'
import { useMatches } from '../matches.js'
import { useFamily } from '../family.js'
import { saveSettings, signIn, signOut, syncNow, useSession, useStore } from '../store.js'
import PlayerPicker from './PlayerPicker.jsx'
import { GrossNet } from './Rounds.jsx'
import { Icon, Page, plural, Row, shortDate } from '../ui.jsx'

const installed = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true
const isIPhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent)

function InstallSteps() {
  if (installed()) return null
  return (
    <p className="note">
      <strong>Put it on your home screen. </strong>
      {isIPhone() ? 'In Safari, tap Share, then Add to Home Screen. Open it from there and enter your code.' : "In your browser's menu, tap Add to Home screen or Install app."}
    </p>
  )
}

export function SignIn() {
  const { code: saved } = useStore()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await signIn(code, theme.player)
      window.scrollTo(0, 0)
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <main className="home">
      <theme.Art />
      <header>
        <h1>High Roller Golf</h1>
        <p>{saved ? 'Your code has changed. Enter the new one to carry on.' : 'A private club. Enter your code to come in.'}</p>
      </header>
      <InstallSteps />
      <form onSubmit={submit}>
        <label>Access code
          <input
            className="code" value={code} onChange={(e) => setCode(e.target.value)}
            autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
          />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy || !code.trim()}>{busy ? 'Checking' : 'Enter'}</button>
      </form>
    </main>
  )
}

export function Welcome() {
  const [name, setName] = useState('')
  return (
    <main className="home">
      <theme.Art />
      <header><h1>You're in</h1><p>{theme.welcome}</p></header>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) saveSettings({ name: name.trim() }) }}>
        <label>First name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} autoComplete="given-name" />
        </label>
        <button className="primary" disabled={!name.trim()}>Get started</button>
      </form>
    </main>
  )
}

export function Home() {
  const { name, rounds, role, index } = useStore()
  const { list } = useMatches()
  useFamily()
  const { unread } = useSession()
  const stats = playerStats(rounds)
  const live = (list || []).filter((m) => m.status === 'live')
  // The coach can fix a round being played, but starts from the scorecard.
  const unfinished = newestFirst(rounds).find((r) => !r.completedAt)
  const open = role === 'player' && unfinished
  const first = name.split(' ')[0]
  const last = newestFirst(rounds).find((r) => r.completedAt)
  const lead = stats.eighteen || stats.nine
  const facts = [
    lead && [lead.average, `${stats.eighteen ? '18' : '9'}-hole average`],
    index != null && [formatIndex(index), 'Handicap'],
    stats.greensPct != null && [`${stats.greensPct}%`, 'Greens'],
    stats.puttsPer18 != null && [stats.puttsPer18, 'Putts per 18'],
  ].filter(Boolean).slice(0, 3)

  return (
    <main className="home">
      <theme.Art />
      {theme.coach && role === 'coach' && <PlayerPicker />}
      <a className="settings-link" href="#/settings" aria-label="Settings"><Icon name="gear" /></a>
      <header>
        <h1>{name || 'New player'}</h1>
        {facts.length > 0
          ? <dl className="facts">{facts.map(([value, label]) => <div key={label}><dd>{value}</dd><dt>{label}</dt></div>)}</dl>
          : <p>{role === 'coach' ? 'No finished rounds yet.' : 'Play your first round and your numbers light up here.'}</p>}
      </header>

      {open ? (
        <a className="play live" href={`#/play/${open.id}`}>
          <span><strong>Finish your round</strong><small>{open.courseName}, {firstOpenHole(open) === -1 ? 'all holes entered' : `hole ${open.holes[firstOpenHole(open)].number}`}</small></span>
          <Icon name="arrow" />
        </a>
      ) : (
        <a className="play" href="#/start"><span><strong>{role === 'coach' && first ? `Score a round for ${first}` : 'Play a round'}</strong></span><Icon name="arrow" /></a>
      )}
      <div className="rows">
        {role === 'coach' && unfinished && <Row href={`/round/${unfinished.id}`} icon="flag" title="Round in progress" sub={unfinished.courseName} live />}
        {open && <Row href="/start" icon="flag" title="Play a new round" />}
        {live.map((m) => <Row key={m.id} href={`/match/${m.id}`} icon="trophy" title={m.name} sub={`Live now, ${m.courseName}`} live />)}
        {live.length === 0 && <Row href="/newmatch" icon="trophy" title={role === 'coach' ? 'Set up a match' : 'Play a match'} sub="Friends, live leaderboard, one winner" />}
        <Row href="/handicap" icon="chart" title="Outdoor Handicap" sub={index == null ? 'Add yours, or have it worked out' : 'What you get, and what to shoot to lower it'} />
        <Row href="/practice" icon="target" title="Practice" sub="13 scored tests, 74 video drills" />
        <Row href="/videos" icon="video" title="Swing videos" sub="Upload a swing and get notes on it" />
        {unread > 0 && <Row href="/messages" icon="note" title={plural(unread, 'new golf note')} live />}
        {last && <Row href={`/round/${last.id}`} icon="list" title="Last round" sub={`${last.courseName}, ${shortDate(last.startedAt)}`} end={<GrossNet total={summarize(last)} />} />}
      </div>
      {theme.HomeExtra && <theme.HomeExtra />}
    </main>
  )
}

export function Settings() {
  const { name: savedName, trackers, role, dirty } = useStore()
  const { offline } = useSession()
  const [name, setName] = useState(savedName)
  const waiting = Object.keys(dirty).length
  const first = savedName.split(' ')[0]

  function leave() {
    const warning = waiting ? `${plural(waiting, 'change')} on this phone ${waiting === 1 ? 'has' : 'have'} not been saved online and will be lost. ` : ''
    if (window.confirm(`${warning}Sign out? You will need your code to get back in.`)) signOut()
  }

  return (
    <Page title="Settings" back="/home">
      <InstallSteps />
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) saveSettings({ name: name.trim() }) }}>
        <label>{role === 'coach' ? "Player's name" : 'Name'}
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} autoComplete="name" />
        </label>
        {name.trim() && name.trim() !== savedName && <button className="secondary">Save name</button>}
      </form>
      <h2>Extra stats</h2>
      <p className="muted">Turn on what you want to log on each hole. Strokes, putts and fairways are always there.</p>
      {TRACKERS.map(([key, title, about]) => (
        <label className="switch" key={key}>
          <span><strong>{title}</strong><small>{about}</small></span>
          <input type="checkbox" role="switch" checked={!!trackers[key]} onChange={(e) => saveSettings({ trackers: { ...trackers, [key]: e.target.checked } })} />
        </label>
      ))}
      {theme.hood && <div className="rows"><Row href="/hood" icon="gear" title="Under the hood" sub="How this app is built, running live" /></div>}
      <h2>Your data</h2>
      <p>{role === 'coach'
        && `You are looking after ${first || 'this player'}. Anything you change here changes on their phone too. `}{waiting ? `${plural(waiting, 'change')} waiting to save online. ${offline ? 'That happens when you have a signal.' : ''}` : 'Everything is saved online and on this phone.'}</p>
      {waiting > 0 && <button className="secondary" onClick={syncNow}>Try now</button>}
      <p className="muted">
        Backdrop: <a href="https://commons.wikimedia.org/wiki/File:Bellagio_Fountain_and_Center_Strip_View.jpg" target="_blank" rel="noreferrer">Bellagio Fountain and Center Strip View</a> by
        Eric Kilby, <a href="https://creativecommons.org/licenses/by-sa/2.0/" target="_blank" rel="noreferrer">CC BY-SA 2.0</a>, resized.{theme.credits.map(([what, url, who, license, licenseUrl]) => (
          <span key={url}> {what}: <a href={url} target="_blank" rel="noreferrer">{who}</a>, <a href={licenseUrl} target="_blank" rel="noreferrer">{license}</a>, cropped and resized.</span>
        ))}
        {' '}Some course cards: <a href="https://opengolfapi.org/attribution" target="_blank" rel="noreferrer">© OpenStreetMap contributors (ODbL 1.0) via OpenGolfAPI</a>.
      </p>
      <button className="danger" onClick={leave}>Sign out</button>
    </Page>
  )
}
