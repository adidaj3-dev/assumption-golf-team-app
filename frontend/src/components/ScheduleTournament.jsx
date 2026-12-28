import { useEffect, useState } from 'react'
import { colors } from '../theme.js'
import { api } from '../api.js'
import {
  finishText, formatDateRange, formatToPar, hasResult, send, TEAM_LABELS, todayIso,
} from '../scheduleApi.js'
import { ResultForm, TournamentForm } from './ScheduleForms.jsx'
import TournamentScores from './TournamentScores.jsx'
import { tone } from '../ui.js'
import { ui } from './scheduleUi.jsx'

// A real tournament in a list: on the calendar, the schedule, or the results.
export function TournamentCard({ tournament: t, onOpen, showTeam = true }) {
  const cancelled = t.status === 'cancelled'
  const result = [finishText(t), t.team_to_par != null && formatToPar(t.team_to_par)].filter(Boolean).join(' · ')
  return (
    <button style={{ ...ui.card, borderLeftColor: cancelled ? colors.gray : colors.primary }} onClick={() => onOpen(t)}>
      <div style={ui.cardTop}>
        <span style={{ ...ui.cardName, ...(cancelled ? { textDecoration: 'line-through' } : {}) }}>{t.name}</span>
        {result && <span style={ui.finish}>{result}</span>}
      </div>
      <div style={ui.cardMeta}>
        {[showTeam && TEAM_LABELS[t.team], formatDateRange(t.start_date, t.end_date), t.course_name || t.location]
          .filter(Boolean).join(' · ')}
        {cancelled && ' · Cancelled'}
      </div>
    </button>
  )
}

export default function ScheduleTournament({ tournamentId, season, isCoach, onBack }) {
  const [t, setT] = useState(null)
  const [mode, setMode] = useState('view') // 'view', 'edit', 'result', 'scores'
  const [error, setError] = useState(null)

  function load() {
    return api(`/schedule/tournaments/${tournamentId}`).then(setT).catch((err) => setError(err.message))
  }
  useEffect(() => { load() }, [tournamentId])

  async function remove() {
    if (!window.confirm(`Delete ${t.name} from the ${TEAM_LABELS[t.team].toLowerCase()}'s schedule? Its result and every player's scores in it go too, and their averages change.`)) return
    try {
      await send('DELETE', `/schedule/tournaments/${t.id}`)
      onBack()
    } catch (err) {
      setError(err.message)
    }
  }

  const backBtn = <button style={ui.linkBtn} onClick={onBack}>← Back</button>
  if (!t) return <div className="on-photo" style={ui.page}>{backBtn}<p style={error ? ui.error : ui.muted}>{error || 'Loading…'}</p></div>

  const done = () => { setMode('view'); load() }
  if (mode === 'edit') return <TournamentForm season={season} tournament={t} onSaved={done} onCancel={() => setMode('view')} />
  if (mode === 'result') return <ResultForm tournament={t} onSaved={done} onCancel={() => setMode('view')} />

  if (mode === 'scores') return <TournamentScores tournament={t} onSaved={done} onCancel={() => setMode('view')} />

  const started = t.start_date <= todayIso()
  const facts = [
    ['Dates', formatDateRange(t.start_date, t.end_date)],
    ['Course', [t.course_name, t.course_par && `par ${t.course_par}`].filter(Boolean).join(', ')],
    ['Where', t.location],
    ['Host', t.host],
  ].filter(([, value]) => value)

  return (
    <div className="on-photo" style={ui.page}>
      {backBtn}
      <h2 style={{ margin: '0.25rem 0' }}>{t.name}</h2>
      <p style={ui.muted}>{TEAM_LABELS[t.team]}{t.status === 'cancelled' && ' · Cancelled'}</p>

      {hasResult(t) ? (
        <div style={styles.result}>
          <div style={styles.finish}>{finishText(t) || 'Final'}</div>
          <div>
            {[t.team_strokes && `Team score ${t.team_strokes}`, t.team_to_par != null && `${formatToPar(t.team_to_par)} to par`]
              .filter(Boolean).join(' · ')}
          </div>
          {t.result_notes && <p style={{ margin: '0.5rem 0 0', whiteSpace: 'pre-wrap' }}>{t.result_notes}</p>}
        </div>
      ) : started && t.status !== 'cancelled' && (
        <p style={ui.muted}>No result posted yet.</p>
      )}

      {t.recap_url && <a style={styles.link} href={t.recap_url} target="_blank" rel="noreferrer">Read the recap</a>}

      {t.player_scores.length > 0 && (
        <>
          <h3 style={ui.sectionTitle}>Our players</h3>
          {t.player_scores.map((p) => (
            <div key={p.player_id} style={styles.playerRow}>
              <span style={{ fontWeight: 600 }}>{p.player_name}</span>
              <span style={styles.rounds}>{p.rounds.length > 1 ? p.rounds.map((r) => r ?? 'DNP').join(' – ') : ''}</span>
              <span style={styles.total}>
                {p.total == null ? '—' : p.to_par == null ? p.total : `${p.total} (${formatToPar(p.to_par)})`}
              </span>
            </div>
          ))}
        </>
      )}
      {isCoach && t.scores_note && <p style={styles.note}><strong>Check the scores.</strong> {t.scores_note}</p>}
      {isCoach && started && t.status !== 'cancelled' && (
        <button style={{ ...ui.secondaryBtn, width: '100%', marginTop: '0.75rem' }} onClick={() => setMode('scores')}>
          {t.player_scores.some((p) => p.total != null) ? 'Review or fix player scores' : 'Add player scores'}
        </button>
      )}

      <dl style={styles.facts}>
        {facts.map(([label, value]) => (
          <div key={label} style={styles.fact}>
            <dt style={styles.factLabel}>{label}</dt>
            <dd style={{ margin: 0 }}>{value}</dd>
          </div>
        ))}
      </dl>
      {t.notes && <p style={{ whiteSpace: 'pre-wrap' }}>{t.notes}</p>}

      {t.results_url && (
        <a style={styles.resultsLink} href={t.results_url} target="_blank" rel="noreferrer">
          {t.results_url.includes('scoreboard.clippd.com') ? 'Full results on Scoreboard' : 'Full results'}
        </a>
      )}

      {error && <p style={ui.error} role="alert">{error}</p>}
      {isCoach && (
        <>
          <div style={ui.actions}>
            <button style={ui.primaryBtn} onClick={() => setMode('result')}>{hasResult(t) ? 'Edit result' : 'Post result'}</button>
            <button style={ui.secondaryBtn} onClick={() => setMode('edit')}>Edit details</button>
          </div>
          <button style={{ ...ui.dangerBtn, marginTop: '0.5rem' }} onClick={remove}>Delete tournament</button>
        </>
      )}
    </div>
  )
}

const styles = {
  result: { padding: '1rem', background: colors.primary, color: colors.white, borderRadius: '0.75rem', margin: '0.75rem 0' },
  finish: { fontSize: '1.5rem', fontWeight: 700 },
  link: { display: 'inline-block', color: tone('accent', colors.primary), fontWeight: 600, padding: '0.6rem 0' },
  resultsLink: {
    display: 'block', margin: '1rem 0', padding: '0.8rem 1rem', textAlign: 'center',
    border: `1px solid ${tone('accent', colors.primary)}`, borderRadius: '0.7rem', color: tone('accent', colors.primary), fontWeight: 650,
  },
  note: { margin: '0.75rem 0', padding: '0.75rem 1rem', background: tone('row', colors.grayLight), borderRadius: '0.7rem' },
  playerRow: {
    display: 'grid',
    gridTemplateColumns: '1fr auto auto',
    gap: '0.75rem',
    padding: '0.6rem 0',
    borderBottom: `1px solid ${tone('line', colors.grayLight)}`,
  },
  rounds: { color: tone('ink-soft', colors.textMuted) },
  total: { fontWeight: 700, fontVariantNumeric: 'tabular-nums' },
  facts: { margin: '1rem 0' },
  fact: { display: 'grid', gridTemplateColumns: '5rem 1fr', padding: '0.4rem 0' },
  factLabel: { color: tone('ink-soft', colors.textMuted) },
}
