import theme from '@theme'
import { useFamily } from './family.js'

const PATHS = {
  home: 'M3 11l9-7 9 7M5.5 9.5V20h13V9.5M10 20v-5.5h4V20',
  flag: 'M6 21V3l11 4-11 4M3.5 21h9',
  target: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 16a4 4 0 100-8 4 4 0 000 8z',
  chart: 'M4 20h16M7 20v-6M12 20V5M17 20v-9',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1',
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM9 19.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
  note: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h3.5',
  video: 'M3 6h12v12H3zM15 10.5l6-3.5v10l-6-3.5',
  trophy: 'M8 4h8v5a4 4 0 01-8 0zM8 5.5H4.5c0 2.8 1.5 4.2 3.8 4.4M16 5.5h3.5c0 2.8-1.5 4.2-3.8 4.4M12 13v4M8 20h8M9.5 20c0-1.8.8-3 2.5-3s2.5 1.2 2.5 3',
  back: 'M19 12H5M11 6l-6 6 6 6',
  arrow: 'M9 6l6 6-6 6',
}

export function Icon({ name, size = 22 }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}

export const go = (path) => { window.location.hash = path }
// Swaps the current screen, so the phone's back button skips it.
export const swap = (path) => window.location.replace(`#${path}`)

export function Page({ title, back, action, photo, children }) {
  const [, section, id] = window.location.hash.split('/')
  // A family photo takes the whole page, except in a match, which is all numbers.
  const { scenes } = useFamily()
  const scene = !(section === 'match' && id) && scenes?.[section]
  const picture = !scene && theme.photos[photo || section]
  return (
    <main className={scene ? 'page scenic' : picture ? 'page pictured' : 'page'} style={scene ? { '--ratio': scene.ratio, '--faces': scene.faces } : undefined}>
      {scene && <div className="scene"><img className="soft" src={scene.soft} alt="" /><img className="sharp" src={scene.src} alt={scene.alt} /></div>}
      <header className="page-head">
        {picture && <img src={picture} alt="" />}
        {(back || action) && (
          <div className="page-top">
            {back ? <a className="small" href={`#${back}`}><Icon name="back" size={18} /> Back</a> : <span />}
            {action}
          </div>
        )}
        <h1>{title}</h1>
      </header>
      {children}
    </main>
  )
}

export function Row({ href, icon, title, sub, end, live }) {
  return (
    <a className={live ? 'row live' : 'row'} href={`#${href}`}>
      {icon && <span className="row-icon"><Icon name={icon} /></span>}
      <span className="row-text"><strong>{title}</strong>{sub && <small>{sub}</small>}</span>
      {end != null && <span className="row-end">{end}</span>}
      <Icon name="arrow" size={18} />
    </a>
  )
}

export function Stats({ items }) {
  return (
    <dl className="stats">
      {items.map(([label, value]) => <div key={label}><dd>{value ?? '–'}</dd><dt>{label}</dt></div>)}
    </dl>
  )
}

export function Choices({ label, options, value, onChange }) {
  return (
    <div className="choices" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={String(v)} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  )
}

export function Tabs({ items, current }) {
  return (
    <div className="choices">
      {items.map(([path, text]) => <a key={path} href={`#${path}`} aria-current={path === current ? 'page' : undefined}>{text}</a>)}
    </div>
  )
}

export const shortDate = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
