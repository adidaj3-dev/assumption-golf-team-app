import { useEffect, useState } from 'react'
import theme from '@theme'
import { startSync, useSession, useStore } from './store.js'
import { Icon } from './ui.jsx'
import { Home, Settings, SignIn, Welcome } from './screens/Home.jsx'
import { CourseForm, PlayStart, Rounds, Scorecard } from './screens/Rounds.jsx'
import Play from './screens/Play.jsx'
import Stats from './screens/Stats.jsx'
import { Combine, Drill, Practice } from './screens/Practice.jsx'
import Handicap from './screens/Handicap.jsx'
import { Matches, MatchPage, MatchScore, NewMatch } from './screens/Match.jsx'
import Hood from './screens/Hood.jsx'
import { Messages, Videos } from './screens/Messages.jsx'

const TABS = [
  ['home', 'Home', 'home'],
  ['rounds', 'Rounds', 'list'],
  ['match', 'Match', 'trophy'],
  ['stats', 'Stats', 'chart'],
  ['practice', 'Practice', 'target'],
  ['messages', 'Messages', 'chat'],
]
const TAB_OF = { round: 'rounds', combine: 'practice', drill: 'practice', videos: 'messages', newmatch: 'match', handicap: 'stats' }
const PLAYER_ONLY = ['play', 'start', 'course', 'newmatch']

const readPath = () => window.location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent)

export default function App() {
  const store = useStore()
  const { saveFailed, rejected, unread } = useSession()
  const [path, setPath] = useState(readPath)

  useEffect(startSync, [])
  useEffect(() => {
    const onChange = () => {
      setPath(readPath())
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  const warning = saveFailed && (
    <p className="save-failed" role="alert">This phone could not save that. Free up some space, or turn off private browsing, then try again.</p>
  )

  if (!store.code || rejected) return <>{warning}<SignIn /></>
  if (!store.name && store.role === 'player') return <>{warning}<Welcome /></>

  const [requested, id, extra] = path
  const section = store.role === 'coach' && PLAYER_ONLY.includes(requested) ? 'home' : requested
  if (section === 'play' && id) return <>{warning}<Play key={path.join('/')} id={id} editHole={extra} /></>

  if (section === 'match' && extra === 'score' && store.role === 'player') return <>{warning}<MatchScore key={id} id={id} /></>

  const screens = {
    start: <PlayStart key={id} picked={id} />,
    course: <CourseForm key={id} id={id} then={extra} />,
    rounds: <Rounds />,
    round: <Scorecard id={id} />,
    match: id ? <MatchPage key={id} id={id} /> : <Matches />,
    newmatch: <NewMatch key={id} picked={id} />,
    handicap: <Handicap />,
    stats: <Stats />,
    practice: <Practice tab={id} />,
    combine: <Combine key={id} slug={id} />,
    drill: <Drill key={id} id={id} />,
    messages: <Messages />,
    videos: <Videos />,
    settings: <Settings />,
    ...(theme.hood && { hood: <Hood /> }),
  }
  const tab = TAB_OF[section] || (TABS.some(([t]) => t === section) ? section : 'home')

  return (
    <div className="shell" key={store.player}>
      {warning}
      {screens[section] || <Home />}
      <nav className="tabs" aria-label="Main">
        {TABS.map(([to, label, icon]) => (
          <a key={to} href={`#/${to}`} aria-current={tab === to ? 'page' : undefined}>
            <Icon name={icon} />{label}
            {to === 'messages' && unread > 0 && <span className="badge" aria-label={`${unread} new`}>{unread}</span>}
          </a>
        ))}
      </nav>
    </div>
  )
}
