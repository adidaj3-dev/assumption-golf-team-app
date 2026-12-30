import { useState } from 'react'
import { linkError, supabase } from '../supabaseClient.js'
import { SEAL_URL } from '../theme.js'
import { loginStyles as styles } from './loginStyles.js'

export default function Login() {
  const [mode, setMode] = useState('signin') // 'signin', 'signup' or 'forgot'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [team, setTeam] = useState('')
  const [error, setError] = useState(
    linkError ? 'That email link is no longer good. If you forgot your password, ask for a new link.' : null,
  )
  const [loading, setLoading] = useState(false)
  const [checkEmail, setCheckEmail] = useState(null) // the message to show after an email went out

  function switchTo(next) {
    setMode(next)
    setError(null)
    setCheckEmail(null)
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    setLoading(true)

    try {
      if (mode === 'signup') {
        const { data, error: signUpError } = await supabase.auth.signUp({ email, password })
        if (signUpError) throw signUpError

        // Create the matching row in the players table.
        // Note: with email confirmation enabled (Supabase default), data.user
        // exists but the session is null until the player clicks the
        // confirmation link in their email — this insert still works because
        // it runs under the newly-created user's own id.
        if (data.user) {
          const { error: insertError } = await supabase
            .from('players')
            .insert({ id: data.user.id, full_name: fullName, role: 'player', team })
          if (insertError) throw insertError
        }

        if (!data.session) {
          setCheckEmail(`We sent a confirmation link to ${email}. Click it, then come back here and sign in.`)
        }
      } else if (mode === 'forgot') {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/`,
        })
        if (resetError) {
          throw new Error(resetError.status === 429
            ? 'Too many emails were sent. Wait a while, then try again.'
            : "We couldn't send the email. Try again later, or ask your coach.")
        }
        setCheckEmail(
          `If ${email} has an account, a link to set a new password is on its way. Check your junk folder too.`,
        )
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email, password })
        if (signInError) throw signInError
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (checkEmail) {
    return (
      <div style={styles.backdrop}>
        <div style={styles.page}>
          <h2>Check your email</h2>
          <p>{checkEmail}</p>
          <button style={styles.linkBtn} onClick={() => switchTo('signin')}>
            Back to sign in
          </button>
        </div>
      </div>
    )
  }

  return (
    <div style={styles.backdrop}>
      <div style={styles.page}>
        <div style={styles.brandRow}>
          <img src={SEAL_URL} alt="Assumption University" style={styles.seal} />
          <div>
            <div style={styles.eyebrow}>ASSUMPTION GREYHOUNDS</div>
            <h2 style={styles.heading}>{{ signin: 'Sign in', signup: 'Create account', forgot: 'Reset password' }[mode]}</h2>
          </div>
        </div>

      <form onSubmit={handleSubmit}>
        {mode === 'signup' && (
          <>
            <label style={styles.label}>Full name</label>
            <input
              style={styles.input}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
            />

            <label style={styles.label}>Team</label>
            <select
              style={styles.input}
              value={team}
              onChange={(e) => setTeam(e.target.value)}
              required
            >
              <option value="" disabled>Select your team…</option>
              <option value="men">Men's Team</option>
              <option value="women">Women's Team</option>
            </select>
          </>
        )}

        <label style={styles.label}>Email</label>
        <input
          type="email"
          style={styles.input}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />

        {mode === 'forgot' ? (
          <p>We'll email you a link to set a new password.</p>
        ) : (
          <>
            <label style={styles.label}>Password</label>
            <input
              type="password"
              style={styles.input}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={6}
              required
            />
          </>
        )}

        {error && <p style={styles.error}>{error}</p>}

        <button style={styles.button} disabled={loading}>
          {loading ? 'Please wait…' : { signin: 'Sign in', signup: 'Sign up', forgot: 'Email me a link' }[mode]}
        </button>
      </form>

      {mode === 'signin' && (
        <button style={styles.linkBtn} onClick={() => switchTo('forgot')}>Forgot your password?</button>
      )}
      <button style={styles.linkBtn} onClick={() => switchTo(mode === 'signin' ? 'signup' : 'signin')}>
        {{
          signin: 'Need an account? Sign up',
          signup: 'Already have an account? Sign in',
          forgot: 'Back to sign in',
        }[mode]}
      </button>
      </div>
    </div>
  )
}
