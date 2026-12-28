import { useEffect, useState } from 'react'
import { api } from '../api.js'
import PlayerProfile from '../components/PlayerProfile.jsx'
import RosterGrid from '../components/RosterGrid.jsx'
import { ui } from '../components/profileStyles.js'

// Players land on their own profile, with teammates one tap away. The coach
// lands on the roster, with a count of new notes and videos on each player.
export default function Profiles({ player, onTeam }) {
  const isCoach = player.role === 'coach'
  const [openId, setOpenId] = useState(isCoach ? null : player.id)
  const [roster, setRoster] = useState(null)
  const [error, setError] = useState(null)

  const loadRoster = () => api('/profiles').then(setRoster).catch((err) => setError(err.message))
  useEffect(() => {
    if (!openId) loadRoster()
  }, [openId])

  if (openId) {
    return (
      <PlayerProfile
        api={api}
        playerId={openId}
        isCoach={isCoach}
        backLabel={openId === player.id ? 'Team roster' : 'Back to roster'}
        onBack={() => { setOpenId(null); onTeam?.('all') }}
      />
    )
  }

  return (
    <div style={ui.page}>
      {isCoach && <AthleticsLink />}
      {isCoach && <SiteSync onDone={loadRoster} />}
      {error && <div style={ui.card}><p style={ui.error}>{error}</p></div>}
      {!roster && !error && <div style={ui.card}><p style={ui.muted}>Loading…</p></div>}
      {roster && <RosterGrid players={roster} onOpen={(p) => { setOpenId(p.id); onTeam?.(p.team) }} />}
    </div>
  )
}

function SiteSync({ onDone }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)

  async function sync() {
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      setResult(await api('/profiles/sync', { method: 'POST' }))
      onDone()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const nicknames = result?.updated.filter((u) => u.app_name.trim() !== u.site_name)
  return (
    <div style={ui.card}>
      <h3 style={ui.h3}>Headshots and player info</h3>
      <p style={{ ...ui.muted, marginBottom: '0.8rem' }}>
        Pulls photos, class year, height, hometown and high school from assumptiongreyhounds.com. Run it again each season.
      </p>
      <button style={ui.primaryBtn} disabled={busy} onClick={sync}>
        {busy ? 'Updating…' : 'Update from Assumption site'}
      </button>
      {error && <p style={ui.error}>{error}</p>}
      {result && (
        <div style={{ ...ui.muted, marginTop: '0.8rem', lineHeight: 1.5 }}>
          <div>Updated {result.updated.length} player{result.updated.length === 1 ? '' : 's'}.</div>
          {nicknames.length > 0 && (
            <div>Matched by nickname: {nicknames.map((u) => `${u.app_name.trim()} = ${u.site_name}`).join(', ')}.</div>
          )}
          {result.team_differs.map((t) => (
            <div key={t.name}>{t.name} is on the {t.site_team}'s roster on the site. To change it here, open the profile and tap Edit info.</div>
          ))}
          {result.not_on_site.length > 0 && <div>Not found on the site: {result.not_on_site.join(', ')}.</div>}
          {result.not_in_app.length > 0 && <div>On the site but not signed up here: {result.not_in_app.join(', ')}.</div>}
        </div>
      )}
    </div>
  )
}

function AthleticsLink() {
  const [token, setToken] = useState(undefined) // undefined = still loading, null = off
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const [error, setError] = useState(null)
  const url = token && `${window.location.origin}/athletics/${token}`

  useEffect(() => {
    api('/athletics-link').then((r) => setToken(r.token)).catch((err) => setError(err.message))
  }, [])

  async function change(method, question) {
    if (question && !window.confirm(question)) return
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      setToken((await api('/athletics-link', { method })).token)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setMessage('Link copied ✓')
    } catch {
      setMessage('Press and hold the link above to copy it.')
    }
  }

  return (
    <div style={ui.card}>
      <h3 style={ui.h3}>Athletic department link</h3>
      <p style={{ ...ui.muted, marginBottom: '0.8rem' }}>
        No login. Anyone who has it can look at every player's profile, rounds and stats, and the sim bay schedule.
        Once you open bay booking, they can also book open bay time under their name. They can't change anything
        else, and notes and swing videos are never included.
      </p>
      {token && (
        <>
          <input
            style={{ ...ui.input, marginBottom: '0.6rem' }}
            value={url}
            readOnly
            aria-label="Athletic department link"
            onFocus={(e) => e.target.select()}
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 1rem', alignItems: 'center' }}>
            <button style={ui.primaryBtn} onClick={copy}>Copy link</button>
            <button
              style={ui.textBtn}
              disabled={busy}
              onClick={() => change('POST', 'Make a new link? The current one stops working right away.')}
            >
              Replace link
            </button>
            <button
              style={ui.textBtn}
              disabled={busy}
              onClick={() => change('DELETE', 'Turn off the link? It stops working right away.')}
            >
              Turn off
            </button>
          </div>
        </>
      )}
      {token === null && (
        <button style={ui.primaryBtn} disabled={busy} onClick={() => change('POST')}>
          {busy ? 'Creating…' : 'Create link'}
        </button>
      )}
      {message && <p style={{ ...ui.muted, marginTop: '0.5rem' }}>{message}</p>}
      {error && <p style={ui.error}>{error}</p>}
    </div>
  )
}
