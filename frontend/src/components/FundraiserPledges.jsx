import { useState } from 'react'
import { formatDay, todayIso } from '../scheduleApi.js'
import { shared } from '../ui.js'
import { Check, dollars, MoneyField, nameOf, PersonSelect, useForm, useSaving } from './fundraiserUi.jsx'
import { Choice, Field, FormActions, ui } from './scheduleUi.jsx'

const KINDS = [
  { value: 'per_birdie', label: 'Per birdie' }, { value: 'flat', label: 'Flat amount' }, { value: 'team', label: 'Team birdies' },
]
const FILTERS = [
  { value: 'all', label: 'All' }, { value: 'unpaid', label: 'Not paid' }, { value: 'unthanked', label: 'Not thanked' },
]

function terms(p) {
  if (p.kind === 'flat') return `${dollars(p.flat_amount)} flat`
  return `${dollars(p.per_birdie)} a birdie${p.kind === 'team' ? ', whole team' : ''}${p.cap ? `, up to ${dollars(p.cap)}` : ''}`
}

// The private donor book. What is owed follows the birdies by itself.
export default function FundraiserPledges({ data, send }) {
  const [editing, setEditing] = useState(null)
  const [filter, setFilter] = useState('all')

  if (editing) return <PledgeForm data={data} send={send} pledge={editing} onDone={() => setEditing(null)} />
  const shown = data.pledges.filter((p) =>
    filter === 'all' || (filter === 'unpaid' ? !p.paid_on : !p.thanked))
  return (
    <>
      <p style={ui.muted}>
        <strong>{dollars(data.totals.still_owed)}</strong> pledged and not paid yet. Names and single pledges are never on the public page.
      </p>
      <button style={shared.primary} onClick={() => setEditing({})}>Add a pledge</button>
      <Choice label="Show" options={FILTERS} value={filter} onChange={setFilter} />
      {shown.length === 0 && <p style={ui.muted}>{filter === 'all' ? 'No pledges yet.' : 'None. All caught up.'}</p>}
      {shown.map((p) => (
        <button key={p.id} style={shared.link} onClick={() => setEditing(p)}>
          <span style={ui.cardTop}>
            <span style={ui.cardName}>{p.donor_name}</span>
            <span style={ui.finish}>{p.paid_on ? `${dollars(p.amount_paid)} paid` : `${dollars(p.pledged)} owed`}</span>
          </span>
          <span style={{ ...ui.cardMeta, display: 'block' }}>
            {[nameOf(data, p.person_id), terms(p), p.thanked ? 'Thanked' : 'Not thanked', p.is_sample && 'Sample'].filter(Boolean).join(' · ')}
          </span>
        </button>
      ))}
    </>
  )
}

function PledgeForm({ data, send, pledge, onDone }) {
  const { form, set, bind } = useForm({
    kind: pledge.kind || 'per_birdie', person_id: pledge.person_id || null, per_birdie: pledge.per_birdie ?? '',
    cap: pledge.cap ?? '', flat_amount: pledge.flat_amount ?? '', donor_name: pledge.donor_name || '',
    contact: pledge.contact || '', pledged_on: pledge.pledged_on || todayIso(), thanked: pledge.thanked || false,
    paid_on: pledge.paid_on || '', amount_paid: pledge.amount_paid ?? '', notes: pledge.notes || '',
  })
  const [saving, run] = useSaving()
  const [paid, setPaid] = useState(!!pledge.paid_on)
  const path = pledge.id ? `/pledges/${pledge.id}` : '/pledges'
  const flat = form.kind === 'flat'

  function markPaid(on) {
    setPaid(on)
    const owed = flat ? form.flat_amount : pledge.pledged || ''
    set(on ? { paid_on: form.paid_on || todayIso(), amount_paid: form.amount_paid || owed } : { paid_on: '', amount_paid: '' })
  }
  async function submit(e) {
    e.preventDefault()
    const body = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v === '' ? null : v]))
    body.donor_name = form.donor_name
    if (await run(() => send(path, { method: pledge.id ? 'PUT' : 'POST', body }))) onDone()
  }
  async function remove() {
    if (window.confirm('Delete this pledge for good?') && await run(() => send(path, { method: 'DELETE' }))) onDone()
  }

  return (
    <form onSubmit={submit}>
      <h3 style={ui.sectionTitle}>{pledge.id ? 'Change this pledge' : 'Add a pledge'}</h3>
      <Choice label="Kind of pledge" options={KINDS} value={form.kind} onChange={(kind) => set({ kind })} />
      {form.kind !== 'team' && (
        <Field label={flat ? 'Backing' : 'Player'}>
          <PersonSelect
            data={data} onlyPlayers={!flat} team={flat ? 'Whole team' : 'Pick a player'}
            value={form.person_id} onChange={(person_id) => set({ person_id })}
          />
        </Field>
      )}
      {flat ? <MoneyField label="Amount" required {...bind('flat_amount')} /> : (
        <div style={ui.pair}>
          <MoneyField label="Per birdie" required {...bind('per_birdie')} />
          <MoneyField label="Cap (optional)" {...bind('cap')} />
        </div>
      )}
      <Field label="Donor"><input required maxLength={300} {...bind('donor_name')} /></Field>
      <Field label="Phone or email"><input maxLength={300} {...bind('contact')} /></Field>
      <Field label="Date pledged"><input type="date" required {...bind('pledged_on')} /></Field>
      <Field label="Notes"><textarea rows={2} maxLength={4000} {...bind('notes')} /></Field>
      <div style={{ marginTop: '0.75rem' }}>
        <Check label="Thanked" checked={form.thanked} onChange={(thanked) => set({ thanked })} />
        <Check label="Paid" checked={paid} onChange={markPaid} />
      </div>
      {paid && (
        <>
          <div style={ui.pair}>
            <MoneyField label="Amount paid" required {...bind('amount_paid')} />
            <Field label="Date paid"><input type="date" required {...bind('paid_on')} /></Field>
          </div>
          <p style={ui.muted}>This adds it to the money raised. Don't also record it under Gifts, or it counts twice.</p>
        </>
      )}
      <FormActions saving={saving} saveLabel="Save pledge" onCancel={onDone} />
      {pledge.id && <button type="button" style={ui.dangerBtn} onClick={remove}>Delete this pledge</button>}
    </form>
  )
}
