import { PHOTOS } from '../theme.js'

// Fixed layer rather than background-attachment: fixed, which is unreliable on
// iOS Safari. `shade` is how much navy sits over the photo: 'home' leaves the
// top clear, 'page' suits white cards, 'text' and
// 'scoring' suit text straight on it. Scoring always fills the screen.
export default function Backdrop({ photo = 'puttingGreen', shade = 'page' }) {
  const { url, position, group, wide } = PHOTOS[photo]
  return (
    <div className={`backdrop backdrop-${shade}`} aria-hidden="true">
      <div className={shade === 'scoring' ? undefined : group ? 'backdrop-group' : wide ? 'backdrop-wide' : undefined} style={{ backgroundImage: `url(${url})`, backgroundPosition: position }} />
    </div>
  )
}
