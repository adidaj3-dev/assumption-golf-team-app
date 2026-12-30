import { useState } from 'react'
import { supabase } from '../supabaseClient.js'
import { loginStyles as styles } from './loginStyles.js'

// Where the link in a "forgot password" email lands, already signed in.
export default function NewPassword({ onDone }) {
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState(null)

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    setSaving(true)
    const { error: updateError } = await supabase.auth.updateUser({ password })
    setSaving(false)
    if (updateError) setError(updateError.message)
    else setSaved(true)
  }

  return (
    <div style={styles.backdrop}>
      <div style={styles.page}>
        {saved ? (
          <>
            <h2 style={styles.heading}>Password changed</h2>
            <p>If you use the app from your Home Screen, open it there and sign in with the new password.</p>
            <button style={styles.button} onClick={onDone}>Continue here</button>
          </>
        ) : (
          <form onSubmit={handleSubmit}>
            <h2 style={styles.heading}>Choose a new password</h2>
            <label style={styles.label}>
              New password
              <input
                type="password"
                autoComplete="new-password"
                style={styles.input}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={6}
                required
              />
            </label>
            <p>Use at least 6 characters.</p>
            {error && <p style={styles.error} role="alert">{error}</p>}
            <button style={styles.button} disabled={saving}>{saving ? 'Saving…' : 'Save password'}</button>
          </form>
        )}
      </div>
    </div>
  )
}
