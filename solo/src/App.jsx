import { useEffect, useState } from 'react'
import { useSaveFailed, useStore } from './store.js'
import { Icon } from './ui.jsx'
import { Home, Settings, Welcome } from './screens/Home.jsx'
import { CourseForm, PlayStart, Rounds, Scorecard } from './screens/Rounds.jsx'
import Play from './screens/Play.jsx'
import Stats from './screens/Stats.jsx'
import { Combine, Drill, Practice } from './screens/Practice.jsx'

const TABS = [
  ['home', 'Home', 'home'],
  ['rounds', 'Rounds', 'list'],
  ['stats', 'Stats', 'chart'],
  ['practice', 'Practice', 'target'],
  ['settings', 'Settings', 'gear'],
]

const readPath = () => window.location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent)

export default function App() {
  const store = useStore()
  const saveFailed = useSaveFailed()
  const [path, setPath] = useState(readPath)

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

  if (!store.name) return <>{warning}<Backdrop /><Welcome /></>

  const [section, id, extra] = path
  if (section === 'play' && id) return <>{warning}<Backdrop quiet /><Play key={path.join('/')} id={id} editHole={extra} /></>

  const screens = {
    start: <PlayStart />,
    course: <CourseForm key={id} id={id} />,
    rounds: <Rounds />,
    round: <Scorecard id={id} />,
    stats: <Stats />,
    practice: <Practice tab={id} />,
    combine: <Combine key={id} slug={id} />,
    drill: <Drill key={id} id={id} />,
    settings: <Settings />,
  }
  const tab = { start: 'home', course: 'home', round: 'rounds', combine: 'practice', drill: 'practice' }[section] || (screens[section] ? section : 'home')

  return (
    <div className="shell">
      {warning}
      <Backdrop />
      {screens[section] || <Home />}
      <nav className="tabs" aria-label="Main">
        {TABS.map(([to, label, icon]) => (
          <a key={to} href={`#/${to}`} aria-current={tab === to ? 'page' : undefined}><Icon name={icon} />{label}</a>
        ))}
      </nav>
    </div>
  )
}

const Backdrop = ({ quiet }) => <div className={`backdrop${quiet ? ' backdrop-quiet' : ''}`} aria-hidden="true" />
