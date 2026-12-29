import { useEffect, useRef, useState } from 'react'
import { dollars, lines, videoSource } from './giving.js'

export function Face({ person }) {
  const [broken, setBroken] = useState(false)
  if (!person.headshot_url || broken) {
    const initials = person.name.split(' ').map((w) => w[0]).join('').slice(0, 2)
    return <span className="give-face give-initials" aria-hidden="true">{initials}</span>
  }
  return <img className="give-face" src={person.headshot_url} alt="" loading="lazy" onError={() => setBroken(true)} />
}

// Raised against a goal. Past the goal the bar turns gold and keeps going: it
// fills with everything raised, and a line marks where the goal was.
export function GoalBar({ raised, goal, big }) {
  const crushed = raised >= goal
  const percent = Math.round((raised / goal) * 100)
  return (
    <div className={`give-goal${big ? ' give-goal-big' : ''}`}>
      <p><strong>{dollars(raised)}</strong> raised of {dollars(goal)}</p>
      <div
        className={`give-bar${crushed ? ' give-bar-gold' : ''}`}
        role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={Math.max(100, percent)}
        aria-valuetext={`${percent}% of goal`}
      >
        <span style={{ width: `${Math.min(100, percent)}%` }} />
        {raised > goal && <i style={{ left: `${(goal / raised) * 100}%` }} />}
      </div>
      <p className="give-soft">
        {crushed ? `${percent}% of goal${raised > goal ? `, ${dollars(raised - goal)} past it` : ''}` : `${dollars(goal - raised)} to go`}
      </p>
    </div>
  )
}

export default function PersonCard({ person, draft, link, title, onGive, picked }) {
  const card = useRef(null)
  const crushed = person.goal > 0 && person.raised >= person.goal
  const celebrate = useSeen(card, crushed)
  const about = [person.class_year, person.hometown].filter(Boolean).join(', from ')
  const first = person.name.split(' ')[0]

  return (
    <article ref={card} id={person.slug} className={`give-card give-person${picked ? ' give-picked' : ''}${crushed ? ' give-crushed' : ''}`}>
      {celebrate && <Confetti />}
      <div className="give-top">
        <Face person={person} />
        <div>
          {person.title && <p className="give-title">{person.title}</p>}
          <h2>{person.name}</h2>
          {about && <p className="give-soft">{about}</p>}
          {crushed && <span className="give-badge">GOAL CRUSHED</span>}
        </div>
      </div>
      <Video link={person.video_url} name={person.name} draft={draft} />
      {person.goal
        ? <GoalBar raised={person.raised} goal={person.goal} />
        : person.raised > 0 && <p className="give-goal"><strong>{dollars(person.raised)}</strong> raised</p>}
      <div className="give-actions">
        {onGive && <button className="btn" onClick={onGive}>Donate for {first}</button>}
        <Share link={link} person={person} title={title} />
      </div>
      {person.bio && (
        <details>
          <summary>More about {first}</summary>
          {lines(person.bio).map((text) => <p key={text}>{text}</p>)}
        </details>
      )}
    </article>
  )
}

function Share({ link, person, title }) {
  const [copied, setCopied] = useState(null)

  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied('Copied')
      setTimeout(() => setCopied(null), 2500)
    } catch {
      window.prompt('Copy this link:', link)
    }
  }
  function share() {
    // Backing out of the share menu counts as an error. There is nothing to fix.
    navigator.share({ title, text: `Back ${person.name} and Assumption Golf`, url: link }).catch(() => {})
  }

  return (
    <>
      <button className="btn btn-quiet" onClick={copy} aria-label={`Copy the link to ${person.name}`} aria-live="polite">{copied || 'Copy link'}</button>
      {navigator.share
        ? <button className="btn btn-quiet" onClick={share} aria-label={`Share ${person.name}`}>Share</button>
        : (
          <a
            className="btn btn-quiet give-btn" target="_blank" rel="noreferrer"
            href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link)}`}
          >
            Facebook
          </a>
        )}
    </>
  )
}

// Nothing plays, or even loads, until it's tapped.
function Video({ link, name, draft }) {
  const [playing, setPlaying] = useState(false)
  if (!link) return draft ? <p className="give-video-empty"><span className="give-tag">Video to come, 45 to 60 seconds</span></p> : null

  const video = videoSource(link)
  if (!video) return null
  if (video.type === 'link') return <a className="btn btn-quiet give-btn" href={video.src} target="_blank" rel="noreferrer">Watch {name}'s video</a>
  if (video.type === 'file') return <video className="give-video" src={video.src} controls playsInline preload="none" poster="/photos/campus.webp" />
  if (playing) {
    return <iframe className="give-video" src={video.src} title={`${name}'s video`} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen />
  }
  return (
    <button
      className="give-video give-play" onClick={() => setPlaying(true)} aria-label={`Play ${name}'s video`}
      style={video.poster ? { backgroundImage: `url(${video.poster})` } : undefined}
    >
      <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="32" /><path d="M26 20l20 12-20 12z" /></svg>
    </button>
  )
}

// True once the card has scrolled into view.
function useSeen(ref, wanted) {
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    if (!wanted || seen || !('IntersectionObserver' in window)) return
    const watcher = new IntersectionObserver(([entry]) => entry.isIntersecting && setSeen(true), { threshold: 0.6 })
    watcher.observe(ref.current)
    return () => watcher.disconnect()
  }, [ref, wanted, seen])
  return seen
}

function Confetti() {
  return (
    <div className="give-confetti" aria-hidden="true">
      {Array.from({ length: 16 }, (_, i) => (
        <span key={i} style={{ left: `${(i * 37) % 97}%`, animationDelay: `${(i % 6) * 0.14}s` }}>{i % 2 ? '22' : ''}</span>
      ))}
    </div>
  )
}
