// The coach's own app: one code, one icon, and a switch between the players.
import '../links/theme.css'
import './theme.css'
import links from '../links/theme.jsx'
import augusta from '../links/public/augusta.webp'
import flag from '../links/public/flag.webp'
import pebble from '../links/public/pebble.webp'
import standrews from '../links/public/st-andrews.webp'

const PHOTOS = { '/augusta.webp': augusta, '/flag.webp': flag, '/pebble.webp': pebble, '/st-andrews.webp': standrews }

export default {
  ...links,
  player: undefined, // whoever is first; the switch on Home picks another
  coach: true,
  hood: false,
  // The Strip, with a ball on a tower of chips and a pair of dice.
  Art: () => <div className="art" aria-hidden="true"><img src="/dice.webp" alt="" width="950" height="783" /></div>,
  Mascot: ({ size }) => <img className="mascot" src="/craps-jd22-192.png" alt="" width={size} height={size} style={{ borderRadius: '22%' }} />,
  noRounds: 'No rounds yet.',
  noMatches: 'No matches yet.',
  photos: Object.fromEntries(Object.entries(links.photos).map(([section, photo]) => [section, PHOTOS[photo]])),
}
