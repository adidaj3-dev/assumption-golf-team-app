import '@fontsource-variable/archivo/wdth.css'
import '@fontsource-variable/source-serif-4/opsz.css'
import './theme.css'
import Art from './Art.jsx'

const COMMONS = 'https://commons.wikimedia.org/wiki/File:'
const CC = 'https://creativecommons.org/licenses/'
const BY_SECTION = {
  'st-andrews': ['rounds', 'round', 'start', 'course', 'play'],
  augusta: ['match', 'newmatch'],
  flag: ['practice', 'drill', 'combine'], // Augusta National again
  pebble: ['stats', 'handicap', 'messages', 'videos', 'settings', 'hood'],
}

export default {
  player: 'p2', // whose golf the coach's code opens here
  Art,
  Mascot: ({ size }) => <img className="mascot" src="/hat.webp" alt="" width={size} height={size} />,
  welcome: 'Pick a name, any name.',
  underPar: (toPar) => (toPar === -1 ? 'Ta-da!' : 'Abracadabra!'),
  noRounds: 'No rounds yet. Nothing up our sleeves.',
  noMatches: 'No matches yet. Place your bets.',
  turn: 'Intermission',
  photos: Object.fromEntries(Object.entries(BY_SECTION).flatMap(([course, sections]) => sections.map((s) => [s, `/${course}.webp`]))),
  // What it shows, where it is from, who took it, and the license.
  credits: [
    ['St Andrews', `${COMMONS}R%26A_Clubhouse,_Old_Course,_Swilcan_Burn_bridge.jpg`, 'Optograph', 'CC BY-SA 3.0', `${CC}by-sa/3.0/`],
    ['Pebble Beach', `${COMMONS}Pebble_Beach_Golf_Links,_hole_7.jpg`, 'Metallion', 'CC BY-SA 3.0', `${CC}by-sa/3.0/`],
    ['Augusta National', `${COMMONS}Masters_Tournament_-_2013_-_Augusta_National_Golf_Club_(8688527925).jpg`, 'Dan Perry', 'CC BY 2.0', `${CC}by/2.0/`],
    ['Augusta National flag', `${COMMONS}The_Masters_-_Augusta_National_(17071934889).jpg`, 'Ryan Schreiber', 'CC BY 2.0', `${CC}by/2.0/`],
  ],
  hood: true,
}
