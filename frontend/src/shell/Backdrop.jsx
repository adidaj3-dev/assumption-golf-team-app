import { SEASON_PHOTOS } from '../theme.js'

// Fixed layer rather than background-attachment: fixed, which is unreliable on
// iOS Safari. Phones show the first photo full screen; wide screens show two
// side by side, because the photos are portrait and blur when stretched.
export default function Backdrop({ season = 'fall', dim = false }) {
  const [first, second] = SEASON_PHOTOS[season]
  return (
    <div className={`backdrop${dim ? ' backdrop-dim' : ''}`} aria-hidden="true">
      <Photo {...first} />
      <Photo {...second} />
    </div>
  )
}

function Photo({ url, position }) {
  return <div style={{ backgroundImage: `url(${url})`, backgroundPosition: position }} />
}
