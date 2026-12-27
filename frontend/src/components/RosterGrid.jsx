import { useState } from 'react'
import { colors } from '../theme.js'
import { ui } from './profileStyles.js'

export function Headshot({ player, size }) {
  const [failedUrl, setFailedUrl] = useState(null)
  const shape = { width: size, height: size, borderRadius: '50%', flexShrink: 0 }
  if (player.headshot_url && player.headshot_url !== failedUrl) {
    return (
      <img
        src={player.headshot_url}
        alt=""
        style={{ ...shape, objectFit: 'cover', objectPosition: 'top', background: colors.grayLight }}
        onError={() => setFailedUrl(player.headshot_url)}
      />
    )
  }
  const initials = player.full_name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()
  return (
    <div
      style={{
        ...shape, background: colors.primary, color: colors.white, fontWeight: 700,
        display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: size * 0.36,
      }}
    >
      {initials}
    </div>
  )
}

const GROUPS = [
  { key: 'men', title: "Men's Team" },
  { key: 'women', title: "Women's Team" },
  { key: null, title: 'No team set' },
]

export default function RosterGrid({ players, onOpen }) {
  return GROUPS.map((g) => {
    const list = players.filter((p) => (p.team || null) === g.key)
    if (list.length === 0) return null
    return (
      <div key={g.title} style={ui.card}>
        <h3 style={ui.h3}>{g.title}</h3>
        <div style={styles.grid}>
          {list.map((p) => (
            <button key={p.id} style={styles.tile} onClick={() => onOpen(p)}>
              <Headshot player={p} size={64} />
              <span style={styles.name}>{p.full_name}</span>
              <span style={styles.sub}>{p.class_year || (p.role === 'captain' ? 'Captain' : '')}</span>
              {p.unread > 0 && <span style={ui.badge}>{p.unread} new</span>}
            </button>
          ))}
        </div>
      </div>
    )
  })
}

const styles = {
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))', gap: '0.6rem' },
  tile: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.3rem',
    background: colors.grayLight, border: 'none', borderRadius: '0.9rem', padding: '0.8rem 0.4rem',
  },
  name: { fontWeight: 600, fontSize: '0.85rem', color: colors.primary, textAlign: 'center' },
  sub: { fontSize: '0.75rem', color: colors.textMuted },
}
