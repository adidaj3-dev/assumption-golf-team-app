import { useState } from 'react'
import { shared } from '../ui.js'
import { Check, dollars, MoneyField, useForm, useSaving } from './fundraiserUi.jsx'
import { Choice, Field, FormActions, TEAMS, ui } from './scheduleUi.jsx'

const KINDS = [{ value: 'player', label: 'Player' }, { value: 'coach', label: 'Coach' }]
const PHOTO_MAX_SIDE = 900

// Shrinks a phone photo to something that loads fast, as a JPEG.
async function shrink(file) {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(image.width, image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.width * scale)
  canvas.height = Math.round(image.height * scale)
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
}

export default function FundraiserPeople({ data, send }) {
  const [editingId, setEditingId] = useState(null) // a person's id, or 'new'
  const [report, setReport] = useState(null)
  const [saving, run] = useSaving()

  if (editingId) {
    const person = data.people.find((p) => p.id === editingId) || {}
    return <PersonForm data={data} send={send} person={person} onDone={() => setEditingId(null)} />
  }
  return (
    <>
      <p style={ui.muted}>In the order they appear. Hide anyone who leaves the team: their page goes, and their gifts still count.</p>
      <div style={ui.actions}>
        <button style={ui.primaryBtn} onClick={() => setEditingId('new')}>Add a person</button>
        <button style={ui.secondaryBtn} disabled={saving} onClick={async () => setReport(await run(() => send('/sync', { method: 'POST' })))}>
          {saving ? 'Checking…' : 'Fill blanks from Assumption site'}
        </button>
      </div>
      {report && (
        <p style={ui.muted} role="status">
          {report.filled.length ? `Filled in ${report.filled.join(', ')}.` : 'Nothing was blank.'}
          {report.not_on_site.length > 0 && ` Not on the site: ${report.not_on_site.join(', ')}.`}
          {report.not_on_page.length > 0 && ` On the site but not on this page: ${report.not_on_page.join(', ')}.`}
        </p>
      )}
      <div style={{ marginTop: '1rem' }}>
        {data.people.map((p) => (
          <button key={p.id} style={{ ...shared.link, opacity: p.hidden ? 0.6 : 1 }} onClick={() => setEditingId(p.id)}>
            <span style={ui.cardTop}>
              <span style={ui.cardName}>{p.position}. {p.name}</span>
              <span style={ui.finish}>{p.goal ? `${dollars(p.raised)} of ${dollars(p.goal)}` : dollars(p.raised)}</span>
            </span>
            <span style={{ ...ui.cardMeta, display: 'block' }}>
              {[p.hidden && 'Hidden', p.title, !p.headshot_url && 'Needs a photo', p.video_url ? 'Has a video' : 'No video yet'].filter(Boolean).join(' · ')}
            </span>
          </button>
        ))}
      </div>
    </>
  )
}

function PersonForm({ data, send, person, onDone }) {
  const { form, set, bind } = useForm({
    name: person.name || '', kind: person.kind || 'player', team: person.team || 'men', title: person.title || '',
    class_year: person.class_year || '', hometown: person.hometown || '', bio: person.bio || '',
    video_url: person.video_url || '', goal: person.id ? person.goal ?? '' : 750,
    position: person.position || data.people.length + 1, hidden: person.hidden || false,
  })
  const [saving, run] = useSaving()
  const [photoError, setPhotoError] = useState(null)

  async function submit(e) {
    e.preventDefault()
    const body = { ...form, goal: form.goal === '' ? null : form.goal, position: Number(form.position) }
    if (await run(() => send(person.id ? `/people/${person.id}` : '/people', { method: person.id ? 'PATCH' : 'POST', body }))) onDone()
  }
  async function newPhoto(e) {
    const [file] = e.target.files
    e.target.value = ''
    if (!file) return
    setPhotoError(null)
    let jpeg
    try {
      jpeg = await shrink(file)
    } catch {
      setPhotoError("That photo couldn't be opened. Try a JPEG or PNG.")
      return
    }
    await run(() => send(`/people/${person.id}/photo`, { method: 'POST', body: { jpeg_base64: jpeg } }))
  }

  return (
    <form onSubmit={submit}>
      <h3 style={ui.sectionTitle}>{person.name || 'Add a person'}</h3>
      {person.id && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          {person.headshot_url && <img src={person.headshot_url} alt="" style={{ width: 88, height: 110, objectFit: 'cover', objectPosition: '50% 12%', borderRadius: '0.8rem' }} />}
          <Field label={person.headshot_url ? 'New photo' : 'Photo'}>
            <input type="file" accept="image/*" disabled={saving} onChange={newPhoto} style={{ maxWidth: '100%', border: 0 }} />
          </Field>
        </div>
      )}
      {!person.id && <p style={ui.muted}>Save first, then add the photo.</p>}
      {photoError && <p style={ui.error} role="alert">{photoError}</p>}
      <Field label="Name"><input required maxLength={120} {...bind('name')} /></Field>
      <div style={{ marginTop: '0.9rem' }}>
        <Choice label="Player or coach" options={KINDS} value={form.kind} onChange={(kind) => set({ kind })} />
        <Choice label="Team" options={TEAMS} value={form.team} onChange={(team) => set({ team })} />
      </div>
      <div style={ui.pair}>
        <Field label="Title"><input maxLength={300} placeholder="Men's captain" {...bind('title')} /></Field>
        <Field label="Year"><input maxLength={300} {...bind('class_year')} /></Field>
        <Field label="Hometown"><input maxLength={300} {...bind('hometown')} /></Field>
        <MoneyField label="Goal (blank for none)" {...bind('goal')} />
      </div>
      <Field label="Video link"><input type="url" placeholder="https://youtu.be/…" {...bind('video_url')} /></Field>
      <p style={ui.muted}>Upload it to YouTube as Unlisted, then paste the link. Vimeo works too.</p>
      <Field label="Bio"><textarea rows={5} maxLength={4000} {...bind('bio')} /></Field>
      <Field label="Place on the page (1 is the top)"><input type="number" inputMode="numeric" min={1} max={999} required {...bind('position')} /></Field>
      <Check label="Hide from the page" checked={form.hidden} onChange={(hidden) => set({ hidden })} />
      <FormActions saving={saving} saveLabel="Save" onCancel={onDone} />
    </form>
  )
}
