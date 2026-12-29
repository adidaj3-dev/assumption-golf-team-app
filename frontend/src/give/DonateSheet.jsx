import { useEffect, useRef, useState } from 'react'
import { creditLine, dollars, givingLink } from './giving.js'

// The one stop between the page and Assumption's giving page. It exists so the
// donor knows what to type there: that comment is how the player gets credit.
export default function DonateSheet({ campaign, person, amount: first, onClose }) {
  const dialog = useRef(null)
  const [amount, setAmount] = useState(first || null)
  const [copied, setCopied] = useState(false)
  const link = givingLink(campaign, person)
  const comment = creditLine(person)

  useEffect(() => {
    const el = dialog.current
    el.showModal()
    return () => el.close()
  }, [])

  async function copy() {
    try {
      await navigator.clipboard.writeText(comment)
      setCopied(true)
    } catch {
      window.prompt('Copy this:', comment)
    }
  }

  return (
    <dialog
      ref={dialog} className="give-sheet" aria-labelledby="give-sheet-title" onCancel={(e) => { e.preventDefault(); onClose() }}
      onClick={(e) => e.target === dialog.current && onClose()}
    >
      <div>
        <h2 id="give-sheet-title">Give for {person ? person.name : 'the whole team'}</h2>
        <div className="give-asks">
          {campaign.ask_levels.map((level) => (
            <button key={level} className={`btn${amount === level ? '' : ' btn-quiet'}`} aria-pressed={amount === level} onClick={() => setAmount(level)}>
              {dollars(level)}
            </button>
          ))}
        </div>
        <ol>
          <li>On Assumption's giving page, enter {amount ? <strong>{dollars(amount)}</strong> : 'any amount you like'}.</li>
          <li>
            In the comment box, put this so {person ? `${person.name.split(' ')[0]} gets credit` : 'it reaches the golf team'}:
            <span className="give-comment"><strong>{comment}</strong><button onClick={copy}>{copied ? 'Copied' : 'Copy'}</button></span>
          </li>
        </ol>
        {link
          ? <a className="btn give-btn" href={link} target="_blank" rel="noreferrer">Go to Assumption's giving page</a>
          : <p className="give-video-empty"><span className="give-tag">Assumption's official giving link goes here</span></p>}
        <button className="btn btn-quiet" onClick={onClose}>Close</button>
      </div>
    </dialog>
  )
}
