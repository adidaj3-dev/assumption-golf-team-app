import { useCallback, useEffect, useState } from 'react'
import { api } from '../api.js'
import FundraiserBirdies from '../components/FundraiserBirdies.jsx'
import FundraiserGifts from '../components/FundraiserGifts.jsx'
import FundraiserPage from '../components/FundraiserPage.jsx'
import FundraiserPeople from '../components/FundraiserPeople.jsx'
import FundraiserPledges from '../components/FundraiserPledges.jsx'
import { Choice, ui } from '../components/scheduleUi.jsx'

const TABS = [
  { value: 'page', label: 'Page', Component: FundraiserPage },
  { value: 'gifts', label: 'Gifts', Component: FundraiserGifts },
  { value: 'pledges', label: 'Pledges', Component: FundraiserPledges },
  { value: 'birdies', label: 'Birdies', Component: FundraiserBirdies },
  { value: 'people', label: 'People', Component: FundraiserPeople },
]

// Coach only: everything behind the public fundraiser page. Each save answers
// with the whole campaign, so every total on every tab stays in step.
export default function Fundraiser() {
  const [list, setList] = useState(null)
  const [data, setData] = useState(null)
  const [tab, setTab] = useState('page')
  const [error, setError] = useState(null)

  const open = useCallback(async (id) => {
    try {
      setData(await api(`/campaigns/${id}`))
      setError(null)
    } catch (err) {
      setError(err.message)
    }
  }, [])

  useEffect(() => {
    api('/campaigns').then((rows) => {
      setList(rows)
      if (rows.length) open(rows[0].id)
    }).catch((err) => setError(err.message))
  }, [open])

  // send('/pledges', { method, body }) saves something and refreshes. It
  // returns the server's answer, or null when it failed and the reason is shown.
  const id = data?.id
  const send = useCallback(async (path, options) => {
    setError(null)
    try {
      const answer = await api(`/campaigns/${id}${path}`, options)
      setData(answer.campaign || answer)
      return answer
    } catch (err) {
      setError(err.message)
      window.scrollTo(0, 0)
      return null
    }
  }, [id])

  if (!data) {
    const empty = list?.length === 0 && 'No fundraiser is set up yet.'
    return <div style={ui.page}><p style={error ? ui.error : ui.muted}>{error || empty || 'Loading…'}</p></div>
  }

  const { Component } = TABS.find((t) => t.value === tab)
  return (
    <div style={ui.page}>
      <h2 style={ui.heading}>{data.title}</h2>
      {list.length > 1 && (
        <Choice label="Fundraiser" options={list.map((c) => ({ value: c.id, label: c.title }))} value={data.id} onChange={open} />
      )}
      <div style={{ overflowX: 'auto' }}>
        <Choice label="Part of the fundraiser" options={TABS} value={tab} onChange={(t) => { setTab(t); setError(null) }} />
      </div>
      {error && <p style={ui.error} role="alert">{error}</p>}
      <Component key={data.id} data={data} send={send} />
    </div>
  )
}
