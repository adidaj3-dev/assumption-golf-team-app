import '@fontsource-variable/archivo/wdth.css'
import './theme.css'

const Bear = ({ size }) => <img className="mascot" src="/bear.svg" alt="" width={size} height={size} />

export default {
  player: 'p1', // whose golf the coach's code opens here
  // The Strip, with a tie-dye ball, bear and all, on a toy-brick tee.
  Art: () => <div className="art" aria-hidden="true"><img src="/bear-ball.webp" alt="" width="660" height="811" /></div>,
  Mascot: Bear,
  welcome: 'Bear down. What should we call you?',
  underPar: () => 'Bear down!',
  noRounds: 'No rounds yet. Bear down and play one.',
  noMatches: 'No matches yet. Somebody has to bear down first.',
  turn: 'Halftime',
  photos: {},
  credits: [],
}
