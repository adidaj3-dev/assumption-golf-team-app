import { useFamily } from '../../src/family.js'
import { useStore } from '../../src/store.js'
import { plural } from '../../src/ui.jsx'
import { LUCKY, lucky, MARATHON } from './lucky.js'

// Below the menu on Home: 22 lilies that bloom hole by hole, the miles walked,
// and the family's own course.
export default function Extra() {
  const { rounds } = useStore()
  const { place, words = {} } = useFamily()
  const { sets, into, left, marathons, mile } = lucky(rounds)
  return (
    <>
      <section className="lucky">
        <h2>{words.lucky || 'Lucky 22'}</h2>
        <div className="blooms" role="img" aria-label={`${into} of ${LUCKY} lilies in bloom`}>
          {Array.from({ length: LUCKY }, (_, i) => <img key={i} src="/lily.webp" alt="" className={i < into ? 'open' : undefined} />)}
        </div>
        <p>{plural(left, 'more hole')} to {sets ? 'the next' : 'your first'} lucky 22.{sets > 0 && ` ${sets === 1 ? 'One bouquet' : `${sets} bouquets`} picked so far.`}</p>
        <div className="miles">
          <progress max={MARATHON} value={mile} aria-label="Miles walked toward a marathon" />
          <p>Mile {mile} of {MARATHON}{marathons > 0 && `, after ${plural(marathons, 'marathon')}`}<small>About 0.3 miles for every hole played</small></p>
        </div>
      </section>
      {place && <figure className="place"><img src="/lilies.webp" alt="" /><figcaption><strong>{place.name}</strong>{place.town}</figcaption></figure>}
    </>
  )
}
