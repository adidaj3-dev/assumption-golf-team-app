import { useState } from 'react'
import { formatDay, todayIso } from '../scheduleApi.js'
import { shared } from '../ui.js'
import { dollars, MoneyField, nameOf, PersonSelect, useForm, useSaving } from './fundraiserUi.jsx'
import { Field, FormActions, ui } from './scheduleUi.jsx'

// Money that has arrived at Assumption, credited to a player or the team.
export default function FundraiserGifts({ data, send }) {
  const [editing, setEditing] = useState(null) // a donation, or {} for a new one

  if (editing) return <GiftForm data={data} send={send} gift={editing} onDone={() => setEditing(null)} />
  return (
    <>
      <p style={ui.muted}>
        <strong>{dollars(data.totals.raised)}</strong> raised, counting paid pledges. Record each gift here once Assumption confirms it.
      </p>
      <button style={shared.primary} onClick={() => setEditing({})}>Record a gift</button>
      {data.donations.length === 0 && <p style={ui.muted}>No gifts yet.</p>}
      {data.donations.map((d) => (
        <button key={d.id} style={shared.link} onClick={() => setEditing(d)}>
          <span style={ui.cardTop}>
            <span style={ui.cardName}>{nameOf(data, d.person_id)}</span>
            <span style={ui.finish}>{dollars(d.amount)}</span>
          </span>
          <span style={{ ...ui.cardMeta, display: 'block' }}>
            {[formatDay(d.donated_on), d.donor_name || 'No donor name', d.is_sample && 'Sample'].filter(Boolean).join(' · ')}
          </span>
        </button>
      ))}
    </>
  )
}

function GiftForm({ data, send, gift, onDone }) {
  const { form, set, bind } = useForm({
    person_id: gift.person_id || null, amount: gift.amount ?? '', donated_on: gift.donated_on || todayIso(),
    donor_name: gift.donor_name || '', notes: gift.notes || '',
  })
  const [saving, run] = useSaving()
  const path = gift.id ? `/donations/${gift.id}` : '/donations'

  async function submit(e) {
    e.preventDefault()
    if (await run(() => send(path, { method: gift.id ? 'PUT' : 'POST', body: form }))) onDone()
  }
  async function remove() {
    if (window.confirm('Delete this gift? The totals will go down.') && await run(() => send(path, { method: 'DELETE' }))) onDone()
  }

  return (
    <form onSubmit={submit}>
      <h3 style={ui.sectionTitle}>{gift.id ? 'Change this gift' : 'Record a gift'}</h3>
      <Field label="Credit it to"><PersonSelect data={data} value={form.person_id} onChange={(person_id) => set({ person_id })} /></Field>
      <div style={ui.pair}>
        <MoneyField label="Amount" required {...bind('amount')} />
        <Field label="Date"><input type="date" required {...bind('donated_on')} /></Field>
      </div>
      <Field label="Donor (optional, only you see it)"><input maxLength={300} {...bind('donor_name')} /></Field>
      <Field label="Notes (only you see them)"><textarea rows={2} maxLength={4000} {...bind('notes')} /></Field>
      <FormActions saving={saving} saveLabel="Save gift" onCancel={onDone} />
      {gift.id && <button type="button" style={ui.dangerBtn} onClick={remove}>Delete this gift</button>}
    </form>
  )
}
