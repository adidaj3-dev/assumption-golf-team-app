import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { shared } from '../ui.js'
import FactsForm from './RecruitFactsForm.jsx'
import { ui } from './scheduleUi.jsx'

// An email the coach reads and types the facts from, when no AI has.
export default function RecruitingEmail({ id, run, onBack, onSaved }) {
  const [email, setEmail] = useState(null)
  useEffect(() => { run(() => api(`/recruiting/emails/${id}`)).then(setEmail) }, [id, run])
  if (!email) return <p style={ui.muted}>Loading…</p>
  return (
    <>
      <button style={shared.back} onClick={onBack}>Back to the list</button>
      <h3 style={ui.sectionTitle}>{email.subject || 'No subject'}</h3>
      <p style={ui.muted}>From {email.from_name} {email.from_email}</p>
      <p style={{ ...shared.row, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.5 }}>{email.body}</p>
      {email.attachments.length > 0 && <p style={ui.muted}>It has attachments. Open them in Outlook.</p>}
      <FactsForm recruit={{ full_name: email.from_name, email: email.from_email }} title="Their facts"
        note="Fill in what the email says and leave the rest blank. Your rules are applied when you save, and a plain reply is started for you."
        onCancel={onBack}
        onSave={async (body) => {
          const recruit = await run(() => api(`/recruiting/emails/${id}/facts`, { method: 'POST', body }))
          if (recruit) onSaved(recruit)
        }} />
    </>
  )
}
