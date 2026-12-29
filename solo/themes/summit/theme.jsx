import '@fontsource-variable/archivo/wdth.css'
import '@fontsource/great-vibes/latin-400.css'
import './theme.css'
import { getFamily, useFamily } from '../../src/family.js'
import Extra from './Extra.jsx'

const COMMONS = 'https://commons.wikimedia.org/wiki/File:'
const CC = 'https://creativecommons.org/licenses/'
const BY_SECTION = {
  fairway: ['rounds', 'round', 'start', 'course', 'play'],
  'red-rock': ['match', 'newmatch'], // just outside Las Vegas
  'indian-creek': ['practice', 'drill', 'combine'],
  'cedar-ridge': ['stats'], // on the way down the Grand Canyon
  'grand-canyon': ['handicap'],
  lilies: ['messages', 'videos', 'settings'],
}
const PHOTOS = Object.fromEntries(Object.entries(BY_SECTION).flatMap(([name, sections]) => sections.map((s) => [s, `/${name}.webp`])))

// The family's own words when signed in, otherwise these.
const say = (key, otherwise) => getFamily().words?.[key] || otherwise

// The Strip, with the ball on a red rock summit: lilies, a climbing rope, a
// race bib, a marathon medal and a lacrosse stick.
function Art() {
  const { art } = useFamily()
  return <div className="art" aria-hidden="true"><img src={art || '/summit.webp'} alt="" width="950" height="800" /></div>
}

export default {
  player: 'p3', // whose golf the coach's code opens here
  Art,
  HomeExtra: Extra,
  Mascot: ({ size }) => <img className="mascot" src="/lily.webp" alt="" width={size} height={size} />,
  get welcome() { return say('welcome', 'What name goes on the race bib?') },
  underPar: (toPar) => (toPar === -1 ? say('birdie', 'In bloom!') : say('eagle', 'Summit!')),
  get noRounds() { return say('noRounds', 'No rounds yet. Every marathon starts with mile one.') },
  get noMatches() { return say('noMatches', 'No matches yet. Rope somebody in.') },
  turn: 'Halfway up',
  photos: PHOTOS,
  // What it shows, where it is from, who took it, and the license.
  credits: [
    ['Red Rock Country Club, Las Vegas', `${COMMONS}Red_Rock_Country_Club_1.jpg`, 'Stan Shebs', 'CC BY-SA 3.0', `${CC}by-sa/3.0/`],
    ['Climbers at Red Rock Canyon', `${COMMONS}Climbers_RedRocks_Nv.JPG`, 'Jarek Tuszyński', 'CC BY-SA 3.0', `${CC}by-sa/3.0/`],
    ['Crack climbing at Indian Creek', `${COMMONS}Crack_climbing_in_Indian_Creek,_Utah.jpg`, 'Crystal', 'CC BY 2.0', `${CC}by/2.0/`],
    ['Cedar Ridge, South Kaibab Trail', `${COMMONS}411_South_Kaibab_Trail_Grand_Canyon_-_Cedar_Ridge_(4759070684).jpg`, 'Grand Canyon National Park', 'CC BY 2.0', `${CC}by/2.0/`],
    ['Grand Canyon from Yaki Point', `${COMMONS}Grand_Canyon_National_Park,_Sunset_from_Yaki_Point_5207_-_Flickr_-_Grand_Canyon_NPS.jpg`, 'Grand Canyon National Park', 'CC BY 2.0', `${CC}by/2.0/`],
    ['Stargazer lilies', `${COMMONS}Stargazer_lily.JPG`, 'Tiffany825', 'CC BY 3.0', `${CC}by/3.0/`],
  ],
}
