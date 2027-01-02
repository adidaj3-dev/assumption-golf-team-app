import { useEffect, useState } from 'react'
import Scorecard from '../pages/Scorecard.jsx'
import { Headshot } from './RosterGrid.jsx'
import PlayerNotes from './PlayerNotes.jsx'
import SeasonAverages from './SeasonAverages.jsx'
import PlayerVideos from './PlayerVideos.jsx'
import { colors } from '../theme.js'
import { shared } from '../ui.js'
import { shortDate, toPar, ui } from './profileStyles.js'

const ROUND_LABELS = { team: 'Team', individual: 'Individual', qualifier: 'Qualifier', tournament: 'Tournament' }

// One player's page. `api` decides who is looking: the signed-in app or the
// athletic department link. The server decides whether notes and videos exist
// for this viewer (can_see_private); it never sends them to anyone else.
export default function PlayerProfile({ api, playerId, isCoach = false, onBack, backLabel }) {
  const [profile, setProfile] = useState(null)
  const [tab, setTab] = useState('stats')
  const [roundId, setRoundId] = useState(null)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let active = true
    setProfile(null)
    setError(null)
    setTab('stats')
    setRoundId(null)
    api(`/players/${playerId}/profile`)
      .then((p) => active && setProfile(p))
      .catch((err) => active && setError(err.message))
    return () => { active = false }
  }, [api, playerId])

  if (roundId) return <Scorecard roundId={roundId} fetcher={api} onBack={() => setRoundId(null)} />

  const tabs = [
    ['stats', 'Stats'],
    ['rounds', 'Rounds'],
    ['combines', 'Skills Tests'],
    ...(profile?.can_see_private ? [['notes', 'Notes'], ['videos', 'Videos']] : []),
  ]
  const details = profile && [profile.class_year, profile.height, profile.hometown, profile.high_school].filter(Boolean)

  return (
    <div style={ui.page}>
      {onBack && <button style={ui.back} onClick={onBack}>← {backLabel}</button>}
      {error && <div style={ui.card}><p style={ui.error}>{error}</p></div>}
      {!profile && !error && <div style={ui.card}><p style={ui.muted}>Loading…</p></div>}
      {profile && (
        <>
          <div style={{ ...ui.card, ...styles.hero }}>
            <Headshot player={profile} size={92} />
            <div style={{ minWidth: 0 }}>
              <h2 style={ui.h2}>{profile.full_name}</h2>
              <p style={ui.muted}>
                {profile.team === 'men' ? "Men's Golf" : profile.team === 'women' ? "Women's Golf" : 'Golf'}
                {profile.role === 'captain' ? ' · Captain' : ''}
              </p>
              {details.length > 0 && <p style={{ ...ui.muted, marginTop: '0.3rem' }}>{details.join(' · ')}</p>}
              <div style={styles.links}>
                {profile.bio_url && (
                  <a href={profile.bio_url} target="_blank" rel="noreferrer" style={styles.link}>Full bio</a>
                )}
                {isCoach && !editing && (
                  <button style={ui.textBtn} onClick={() => setEditing(true)}>Edit info</button>
                )}
              </div>
            </div>
          </div>

          {editing && (
            <EditInfo
              api={api}
              profile={profile}
              onCancel={() => setEditing(false)}
              onSaved={(p) => { setProfile(p); setEditing(false) }}
            />
          )}

          <div style={ui.tabs} role="tablist">
            {tabs.map(([key, label]) => (
              <button
                key={key}
                role="tab"
                aria-selected={tab === key}
                style={{ ...ui.tab, ...(tab === key ? ui.tabActive : {}) }}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === 'stats' && (
            <>
              <SeasonAverages api={api} playerId={playerId} style={ui.card} />
              <StatsTab api={api} playerId={playerId} />
            </>
          )}
          {tab === 'rounds' && <RoundsTab api={api} playerId={playerId} onOpen={setRoundId} />}
          {tab === 'combines' && <CombinesTab api={api} playerId={playerId} />}
          {tab === 'notes' && <PlayerNotes api={api} playerId={playerId} isCoach={isCoach} />}
          {tab === 'videos' && <PlayerVideos api={api} playerId={playerId} isCoach={isCoach} />}
        </>
      )}
    </div>
  )
}

function useLoad(api, path) {
  const [state, setState] = useState({})
  useEffect(() => {
    let active = true
    setState({})
    api(path)
      .then((data) => active && setState({ data }))
      .catch((err) => active && setState({ error: err.message }))
    return () => { active = false }
  }, [api, path])
  return state
}

function Pending({ error }) {
  return <div style={ui.card}>{error ? <p style={ui.error}>{error}</p> : <p style={ui.muted}>Loading…</p>}</div>
}

function StatsTab({ api, playerId }) {
  const { data: s, error } = useLoad(api, `/players/${playerId}/stats`)
  if (!s) return <Pending error={error} />
  if (!s.rounds_played) return <div style={ui.card}><p style={ui.muted}>No completed rounds yet.</p></div>
  const pct = (v) => (v != null ? `${v}%` : '—')
  return (
    <>
      <div style={ui.card}>
        <h3 style={ui.h3}>All rounds</h3>
        <div style={styles.statGrid}>
          <Stat label="Scoring" value={toPar(s.scoring_avg_to_par)} />
          <Stat label="Qualifying" value={toPar(s.qualifying_avg_to_par)} />
          <Stat label="Tournament" value={toPar(s.tournament_avg_to_par)} />
          <Stat label="Greens" value={pct(s.gir_pct)} />
          <Stat label="Fairways" value={pct(s.fairway_pct)} />
          <Stat label="Putts / round" value={s.putts_per_round ?? '—'} />
        </div>
        <p style={{ ...ui.muted, marginTop: '0.7rem' }}>
          From {s.rounds_played} completed round{s.rounds_played === 1 ? '' : 's'}
        </p>
      </div>
      {s.last_round && (
        <div style={ui.card}>
          <h3 style={ui.h3}>Most recent round</h3>
          <div style={styles.statGrid}>
            <Stat label="Front 9" value={toPar(s.last_round.front9_to_par)} />
            <Stat label="Back 9" value={toPar(s.last_round.back9_to_par)} />
            <Stat label="Total" value={toPar(s.last_round.total_to_par)} />
          </div>
        </div>
      )}
    </>
  )
}

function Stat({ label, value }) {
  return (
    <div style={styles.stat}>
      <div style={styles.statValue}>{value}</div>
      <div style={styles.statLabel}>{label}</div>
    </div>
  )
}

function RoundsTab({ api, playerId, onOpen }) {
  const { data: rounds, error } = useLoad(api, `/players/${playerId}/rounds`)
  if (!rounds) return <Pending error={error} />
  return (
    <div style={ui.card}>
      <h3 style={ui.h3}>Rounds</h3>
      {rounds.length === 0 && <p style={ui.muted}>No rounds yet.</p>}
      {rounds.map((r) => (
        <button key={r.id} style={ui.row} onClick={() => onOpen(r.id)}>
          <div>
            <div style={ui.rowTitle}>{r.course_name}</div>
            <div style={ui.rowSub}>
              {shortDate(r.started_at)} · {ROUND_LABELS[r.round_type] || r.round_type} ·{' '}
              {r.is_summary ? 'total only' : `${r.holes_played} holes`}{r.completed ? '' : ' · in progress'}
            </div>
          </div>
          <div style={ui.rowValue}>{toPar(r.score_to_par)}</div>
        </button>
      ))}
    </div>
  )
}

const scored = (test, value) => `${test.signed && value > 0 ? '+' : ''}${value}`

function CombinesTab({ api, playerId }) {
  const { data, error } = useLoad(api, `/players/${playerId}/combines/summary`)
  if (!data) return <Pending error={error} />
  const done = data.filter((c) => c.attempts_count > 0)
  return (
    <div style={ui.card}>
      <h3 style={ui.h3}>Skills tests</h3>
      {done.length === 0 && <p style={ui.muted}>No skills tests logged yet.</p>}
      {done.map((c) => (
        <div key={c.slug} style={ui.row}>
          <div>
            <div style={ui.rowTitle}>{c.name}</div>
            <div style={ui.rowSub}>
              {c.category} · {c.attempts_count} attempt{c.attempts_count === 1 ? '' : 's'} · best {scored(c, c.best)}
              <br />
              {c.level_points != null && `${c.level_points} level points · ${c.level}`}
            </div>
          </div>
          <div style={{ ...ui.rowValue, textAlign: 'right' }}>{scored(c, c.average)}<div style={ui.rowSub}>{c.max_points ? `of ${c.max_points}` : c.unit}</div></div>
        </div>
      ))}
    </div>
  )
}

const INFO_FIELDS = [
  ['class_year', 'Class year'],
  ['height', 'Height'],
  ['hometown', 'Hometown'],
  ['high_school', 'High school'],
  ['headshot_url', 'Headshot link (https://…)'],
  ['bio_url', 'Bio page link (https://…)'],
]

function EditInfo({ api, profile, onCancel, onSaved }) {
  const [form, setForm] = useState(() => Object.fromEntries([...INFO_FIELDS, ['team']].map(([k]) => [k, profile[k] || ''])))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  async function save(e) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      onSaved(await api(`/players/${profile.id}/profile`, { method: 'PUT', body: form }))
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <form style={ui.card} onSubmit={save}>
      <h3 style={ui.h3}>Edit info</h3>
      {INFO_FIELDS.map(([key, label]) => (
        <label key={key} style={styles.field}>
          {label}
          <input style={ui.input} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
        </label>
      ))}
      <label style={styles.field}>
        Team
        <select style={ui.input} value={form.team} onChange={(e) => setForm({ ...form, team: e.target.value })}>
          {!profile.team && <option value="">Not set</option>}
          <option value="men">Men's</option>
          <option value="women">Women's</option>
        </select>
      </label>
      <div style={{ display: 'flex', gap: '0.6rem' }}>
        <button style={ui.primaryBtn} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        <button type="button" style={ui.secondaryBtn} onClick={onCancel}>Cancel</button>
      </div>
      {error && <p style={ui.error}>{error}</p>}
    </form>
  )
}

const styles = {
  hero: { display: 'flex', alignItems: 'center', gap: '1rem' },
  links: { display: 'flex', alignItems: 'center', gap: '1rem' },
  link: { color: colors.primary, fontSize: '0.85rem', fontWeight: 600 },
  statGrid: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.6rem' },
  stat: shared.stat,
  statValue: { ...shared.statValue, fontSize: '1.5rem' },
  statLabel: shared.statLabel,
  field: { display: 'block', fontSize: '0.8rem', color: colors.textMuted, marginBottom: '0.7rem' },
}
