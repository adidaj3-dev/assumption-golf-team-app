import { useCallback, useEffect, useState } from 'react'
import HeaderBar from '../components/HeaderBar.jsx'
import Icon from '../shell/Icon.jsx'
import DonateSheet from './DonateSheet.jsx'
import { PHOTOS } from '../theme.js'
import PersonCard, { Face } from './PersonCard.jsx'
import { daysUntil, dollars, lines, loadCampaign, mailto, readAddress, shareLink } from './giving.js'
import './give.css'

const REFRESH_MS = 60 * 1000

// The public fundraiser page. No sign-in. Everything on it comes from one
// call, which never includes a donor's name or a single gift.
export default function GivePage() {
  const [address] = useState(() => readAddress(window.location))
  const [data, setData] = useState(null)
  const [problem, setProblem] = useState(null) // 'missing' | 'offline'

  const load = useCallback(async () => {
    try {
      const next = await loadCampaign(address.campaign, address.preview)
      setProblem(next ? null : 'missing')
      setData(next)
    } catch {
      setProblem('offline') // keeps showing the last totals, if there are any
    }
  }, [address])

  useEffect(() => {
    load()
    const timer = setInterval(() => document.visibilityState === 'visible' && load(), REFRESH_MS)
    return () => clearInterval(timer)
  }, [load])

  return (
    <div className="give">
      <HeaderBar />
      {data ? <Campaign data={data} address={address} /> : (
        <div className="panel">
          {problem === 'missing' && <p>This page isn't open. Check that you have the full link.</p>}
          {problem === 'offline' && <><p>Can't load the page right now.</p><button className="btn" onClick={load}>Try again</button></>}
          {!problem && <p>Loading…</p>}
        </div>
      )}
    </div>
  )
}

function Campaign({ data, address }) {
  const [giving, setGiving] = useState(null) // { person, amount } while the donate sheet is open
  const draft = data.status === 'draft'
  const open = data.status !== 'closed'
  const give = open ? (person, amount) => setGiving({ person, amount }) : null
  const share = (person) => shareLink(data, address.preview, person)
  const players = data.people.filter((p) => p.kind === 'player')

  useEffect(() => { document.title = `${data.title} | Assumption Golf` }, [data.title])

  // A player's own link opens the page at their card.
  useEffect(() => {
    if (address.person) document.getElementById(address.person)?.scrollIntoView({ block: 'center' })
  }, [address.person])

  return (
    <>
      {draft && (
        <p className="give-draft" role="status">
          Preview, not public yet.{data.has_sample && ' The dollar and birdie numbers are samples.'} Gold tags mark what is still to come.
        </p>
      )}
      <main>
        <header className="give-hero">
          <Photo name="campus" eager />
          {data.mottos && <div className="give-mottos">{lines(data.mottos).map((motto) => <p key={motto}>{motto}</p>)}</div>}
          <h1>{data.title}</h1>
          {data.tagline && <p className="give-tagline">{data.tagline}</p>}
          {data.story && lines(data.story).map((text) => <p key={text}>{text}</p>)}
        </header>

        <section className="give-card" aria-label="Raised so far">
          <p className="give-total"><strong>{dollars(data.raised)}</strong> raised so far</p>
          <p className="give-soft">One total for the men's and women's teams together.</p>
          {data.birdie_challenge && data.still_owed > 0 && (
            <p className="give-soft">Plus {dollars(data.still_owed)} pledged on birdies so far, collected after the season.</p>
          )}
          <Countdown deadline={data.deadline} open={open} draft={draft} />
          {give && (
            <div className="give-asks">
              {data.ask_levels.map((amount) => (
                <button key={amount} className="btn" onClick={() => give(null, amount)}>{dollars(amount)}</button>
              ))}
            </div>
          )}
          {give && <p className="give-soft">Give to the whole team here, or pick a player below.</p>}
        </section>

        <Band photo="puttingGreen" title="Meet the Hounds" />
        <nav className="give-faces" aria-label="Jump to a player">
          {data.people.map((p) => (
            <a key={p.slug} href={`#${p.slug}`}>
              <Face person={p} />
              <span>{p.name.split(' ')[0]}</span>
            </a>
          ))}
        </nav>

        <div className="give-people">
          {data.people.map((p) => (
            <PersonCard
              key={p.slug} person={p} draft={draft} link={share(p)} title={data.title}
              onGive={give && (() => give(p))} picked={p.slug === address.person}
            />
          ))}
        </div>

        {data.birdie_challenge && (
          <>
            <Band photo="womensDrive" position="10% 8%" title="Birdie Pledge Challenge" />
            <BirdieChallenge data={data} players={players} open={open} />
          </>
        )}

        <Band photo="mensTeam" position="50% 15%" title="On the road" />
        <div className="give-pair">
          <List title="What your gift pays for" text={data.funds} draft={draft} />
          <List title="Results so far" text={data.results} draft={draft} />
          <List title="Spring schedule" text={data.schedule} draft={draft} />
        </div>

        <Sponsors data={data} draft={draft} />
      </main>
      <footer className="give-foot">
        Every gift is made on Assumption University's official giving page. This site never takes payments.
      </footer>
      {giving && <DonateSheet campaign={data} {...giving} onClose={() => setGiving(null)} />}
    </>
  )
}

// One of the app's own photos across the page, fading into the navy like the
// app's screens do. The words on it are the section's heading.
function Photo({ name, position, eager }) {
  const { url } = PHOTOS[name]
  return <div className="give-photo" aria-hidden="true"><img src={url} alt="" loading={eager ? 'eager' : 'lazy'} style={{ objectPosition: position || PHOTOS[name].position }} /></div>
}

// `position` is for pictures whose heads the strip would cut off.
const Band = ({ photo, position, title }) => <div className="give-band"><Photo name={photo} position={position} /><h2>{title}</h2></div>

export const Tag = ({ children }) => <span className="give-tag">{children}</span>

function Countdown({ deadline, open, draft }) {
  if (!open) return <p className="give-count"><strong>This fundraiser has ended.</strong> Thank you for backing the Greyhounds.</p>
  if (!deadline) return draft ? <p className="give-count"><Tag>Deadline to be set</Tag></p> : null
  const days = daysUntil(deadline)
  if (days < 0) return null
  const day = new Date(`${deadline}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
  return (
    <p className="give-count">
      <strong>{days === 0 ? 'Last day' : `${days} day${days === 1 ? '' : 's'} left`}</strong> Ends {day}
    </p>
  )
}

function List({ title, text, draft }) {
  const items = lines(text)
  if (!items.length && !draft) return null
  return (
    <section className="give-card">
      <h2>{title}</h2>
      {items.length ? <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul> : <Tag>To be added</Tag>}
    </section>
  )
}

const SHORT_LIST = 10

function BirdieChallenge({ data, players, open }) {
  const [all, setAll] = useState(false)
  const ranked = [...players].sort((a, b) => b.birdie_count - a.birdie_count || b.pledged - a.pledged)
  const shown = all ? ranked : ranked.slice(0, SHORT_LIST)
  const pledgeMail = data.sponsor_email && mailto(
    data.sponsor_email, `${data.title}: birdie pledge`,
    'I would like to make a birdie pledge.\n\nMy name:\nPlayer I am backing (or the whole team):\nAmount per birdie ($1, $2, $5 or $22):\nMost I want to give in total (optional):\nOr one flat amount:\nBest phone or email:\n',
  )
  return (
    <section className="give-card">
      <p>
        Pledge $1, $2, $5 or $22 for every birdie your player makes this season. Eagles count double. Set a cap if you
        want one, or pledge a flat amount.
      </p>
      <p>You pay nothing now. After the season we add it up, and you pay on Assumption's official giving page.</p>
      {open && pledgeMail && <a className="btn give-btn" href={pledgeMail}>Make a birdie pledge</a>}
      <table className="give-table">
        <thead><tr><th>Player</th><th>Birdies</th><th>Pledged so far</th></tr></thead>
        <tbody>
          {shown.map((p) => (
            <tr key={p.slug}>
              <td><a href={`#${p.slug}`}>{p.name}</a></td>
              <td>
                {p.birdie_count}
                {p.eagles > 0 && <small>with {p.eagles} eagle{p.eagles === 1 ? '' : 's'}</small>}
              </td>
              <td>{dollars(p.pledged)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {ranked.length > SHORT_LIST && (
        <button className="btn btn-quiet" onClick={() => setAll(!all)}>{all ? 'Show the top 10' : `Show all ${ranked.length} players`}</button>
      )}
      <p className="give-soft">Pledged so far is birdies times the amount pledged. It is not money collected yet.</p>
    </section>
  )
}

function Sponsors({ data, draft }) {
  const levels = lines(data.sponsor_levels).map((line) => line.split('|').map((part) => part.trim()))
  const sponsors = lines(data.sponsors)
  if (!levels.length && !sponsors.length) return null
  return (
    <>
      <Band photo="womensFinish" position="60% 8%" title="Sponsor the team" />
      <section className="give-card">
        {sponsors.length > 0 && <p>Thank you to our sponsors: <strong>{sponsors.join(', ')}</strong></p>}
        {draft && <Tag>Benefits need Athletics' approval</Tag>}
        <p className="give-soft">Every sponsorship goes through Assumption University's official process.</p>
        <ul className="give-levels">
          {levels.map(([name, amount, benefits]) => (
            <li key={name}>
              <span><strong>{name}</strong>{benefits && <small>{benefits}</small>}</span>
              <b>{amount}</b>
            </li>
          ))}
        </ul>
        {data.sponsor_email && data.status !== 'closed' && (
          <a className="btn give-btn" href={mailto(data.sponsor_email, `${data.title}: sponsorship`)}>
            <Icon name="flag" /> Become a Sponsor
          </a>
        )}
      </section>
    </>
  )
}
