import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient.js'
import { colors } from '../theme.js'
import HeaderBar from './HeaderBar.jsx'

// Header tracks its own session (instead of taking it as a prop) so the
// Sign Out button is always available on every screen — including a
// broken/stuck loading screen elsewhere in the app, which is exactly the
// situation a signed-in-but-can't-proceed player needs a way out of.
export default function Header() {
  const [session, setSession] = useState(null)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: listener } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => listener.subscription.unsubscribe()
  }, [])

  return (
    <HeaderBar>
      {session && (
        <button style={styles.signOutBtn} onClick={() => supabase.auth.signOut()}>
          Sign Out
        </button>
      )}
    </HeaderBar>
  )
}

const styles = {
  signOutBtn: {
    background: 'none',
    border: `1px solid ${colors.gray}`,
    borderRadius: '0.4rem',
    color: colors.textMuted,
    fontSize: '0.68rem',
    fontWeight: 600,
    letterSpacing: '0.03em',
    padding: '0.3rem 0.5rem',
    whiteSpace: 'nowrap',
  },
}
