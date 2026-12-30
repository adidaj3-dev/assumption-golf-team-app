import { useCallback, useEffect, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { openedFromReset, supabase } from '../supabaseClient.js'
import ErrorBoundary from '../components/ErrorBoundary.jsx'
import Header from '../components/Header.jsx'
import Login from '../pages/Login.jsx'
import NewPassword from '../pages/NewPassword.jsx'
import { SEAL_URL } from '../theme.js'
import Backdrop from './Backdrop.jsx'
import Icon from './Icon.jsx'
import { SECTIONS, sectionsFor } from './nav.jsx'
import { SEASONS, useSeasonState } from './season.js'

const signOut = () => supabase.auth.signOut()

// Loads who is signed in, then shows the season switcher, the menus and the
// open section. The section is kept in the address (/?go=standings), so the
// phone's back button works and no extra hosting rules are needed.
export default function SignedInApp() {
  const [session, setSession] = useState(undefined)
  const [player, setPlayer] = useState(null)
  const [profileError, setProfileError] = useState(false)
  const [resetting, setResetting] = useState(openedFromReset)
  const userId = session?.user.id

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: listener } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setResetting(true)
      setSession(s)
    })
    return () => listener.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    setPlayer(null)
    setProfileError(false)
    if (!userId) return
    supabase.from('players').select('*').eq('id', userId).single().then(({ data, error }) => {
      if (error) setProfileError(true)
      else setPlayer(data)
    })
  }, [userId])

  if (session === null) return <><Header /><Login /></>
  if (session && resetting) return <><Header /><NewPassword onDone={() => setResetting(false)} /></>

  if (!session || !player) {
    return (
      <>
        <Backdrop photo="campus" />
        <div className="content">
          <div className="panel">
            {profileError ? (
              <>
                <h2>We couldn't open your profile</h2>
                <p>
                  Check your connection and try again. If it keeps happening, this login may not have a player
                  profile. Sign out and use the account you normally use.
                </p>
                <button className="btn" onClick={() => window.location.reload()}>Try again</button>
                <button className="btn btn-quiet" onClick={signOut}>Sign out</button>
              </>
            ) : <p>Loading…</p>}
          </div>
        </div>
      </>
    )
  }

  return <Shell session={session} player={player} />
}

function Shell({ session, player }) {
  const season = useSeasonState(true)
  const location = useLocation()
  const [query, setQuery] = useSearchParams()
  const [menuOpen, setMenuOpen] = useState(false)
  const [busy, setBusy] = useState(false) // mid-round: hide the menus so nothing interrupts scoring

  const [viewing, setViewing] = useState({}) // which team the open section is showing

  const sections = sectionsFor(player, season.kind)
  const listed = sections.filter((s) => !s.hidden)
  const { go: wanted, ...params } = Object.fromEntries(query)
  const section = sections.find((s) => s.key === wanted) || SECTIONS[0]

  const onTeam = useCallback((team, board) => setViewing({ section: section.key, team, board }), [section.key])
  // Whose photos to show: the team on screen, or else the player's own. The coach has no team.
  const shown = viewing.section === section.key ? viewing : {}
  const team = shown.team && shown.team !== 'all' ? shown.team : player.role !== 'coach' && player.team
  const photo = section.boards?.[shown.board]?.[team] || section[`${team}Photo`] || section.photo

  const go = useCallback((key, extra = {}) => {
    setMenuOpen(false)
    setQuery(key === 'home' ? {} : { go: key, ...extra })
  }, [setQuery])

  useEffect(() => { window.scrollTo(0, 0) }, [location.key])

  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e) => e.key === 'Escape' && setMenuOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen])

  const switcher = (
    <div className="seasons" role="group" aria-label="Season">
      {SEASONS.map((s) => (
        <button key={s.kind} aria-pressed={season.kind === s.kind} onClick={() => season.choose(s.kind)}>
          {s.short || s.label}
        </button>
      ))}
    </div>
  )

  return (
    <div className={`shell season-${season.kind}${busy ? ' shell-busy' : ''}`}>
      {busy
        ? <Backdrop photo={team === 'women' ? 'womensFinish' : 'yardageBook'} shade="scoring" />
        : <Backdrop photo={photo} shade={section.shade} />}

      {!busy && (
        <>
          <header className="topbar">
            <button className="brand" onClick={() => go('home')} aria-label="Home">
              <img src={SEAL_URL} alt="" />
            </button>
            {switcher}
          </header>

          {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}

          <aside className={`side${menuOpen ? ' side-open' : ''}`}>
            <div className="side-brand">
              <img src={SEAL_URL} alt="" />
              <strong>Greyhounds Golf</strong>
              <button className="side-close" onClick={() => setMenuOpen(false)} aria-label="Close menu">
                <Icon name="close" />
              </button>
            </div>
            {switcher}
            <nav aria-label="All sections">
              {listed.map((s, i) => (
                <div key={s.key}>
                  {s.group && s.group !== listed[i - 1]?.group && <h3>{s.group}</h3>}
                  <button
                    className="side-link"
                    aria-current={section.key === s.key ? 'page' : undefined}
                    onClick={() => go(s.key)}
                  >
                    <Icon name={s.icon} /> {s.label}
                  </button>
                </div>
              ))}
            </nav>
            <div className="side-user">
              <span>{player.full_name}</span>
              <button onClick={signOut}>Sign out</button>
            </div>
          </aside>
        </>
      )}

      <main className="content">
        <ErrorBoundary key={location.key}>
          {section.render({ player, session, season, params, go, setBusy, onTeam })}
        </ErrorBoundary>
      </main>

      {!busy && (
        <nav className="bottombar" aria-label="Shortcuts">
          {listed.filter((s) => s.bottom).map((s) => (
            <button key={s.key} aria-current={section.key === s.key ? 'page' : undefined} onClick={() => go(s.key)}>
              <Icon name={s.icon} />{s.bottom}
            </button>
          ))}
          <button aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}><Icon name="menu" />Menu</button>
        </nav>
      )}
    </div>
  )
}
