import AssistantCoach from '../pages/AssistantCoach.jsx'
import BaySchedule from '../pages/BaySchedule.jsx'
import CoachDashboard from '../pages/CoachDashboard.jsx'
import CourseLibrary from '../pages/CourseLibrary.jsx'
import CourseSetup from '../pages/CourseSetup.jsx'
import Fundraiser from '../pages/Fundraiser.jsx'
import Lineup from '../pages/Lineup.jsx'
import Practice from '../pages/Practice.jsx'
import Profiles from '../pages/Profiles.jsx'
import Program from '../pages/Program.jsx'
import QualifierGroups from '../pages/QualifierGroups.jsx'
import QualifierRound from '../pages/QualifierRound.jsx'
import Recruiting from '../pages/Recruiting.jsx'
import ScoreEntry from '../pages/ScoreEntry.jsx'
import SeasonCalendar from '../pages/SeasonCalendar.jsx'
import Standings from '../pages/Standings.jsx'
import Stats from '../pages/Stats.jsx'
import Tournaments from '../pages/Tournaments.jsx'
import WinterCombines from '../pages/WinterCombines.jsx'
import WinterSettings from '../pages/WinterSettings.jsx'
import WinterTournaments from '../pages/WinterTournaments.jsx'
import Home from './Home.jsx'
import WinterHome from './WinterHome.jsx'

// Every section of the signed-in app. This list drives the sidebar, the phone
// menu and the bottom bar, so a new section only needs an entry here.
//
//   render   gets { player, session, season, params, go, setBusy, onTeam }
//            season = { kind: 'fall' | 'spring' | 'winter', label, id, startDate, endDate }
//            go('key', { name: 'value' }) opens a section; values arrive in its params
//   seasons  where it shows (default: fall and spring)
//   roles    who sees it (default: everyone)
//   photo    the picture behind it, from PHOTOS in theme.js. With a menPhoto too, it is
//            the one for both teams at once (the coach's mixed pages)
//            onTeam('men' | 'women') tells the shell whose photo to show; 'all' for neither
//   menPhoto, womenPhoto  each side's own, also used for that team's players
//   boards   { name: { men, women } } photos for a page's sub-screens, shown by onTeam(team, name)
//   shade    how the photo is darkened, see Backdrop.jsx
//   bottom   short label in the phone's bottom bar
//   hidden   can be opened with go(), but is not listed in the menus
const MAIN = ['fall', 'spring']
const WINTER = ['winter']
const ALL = ['fall', 'spring', 'winter']

export const SECTIONS = [
  {
    key: 'home', label: 'Home', photo: 'campus', shade: 'home', icon: 'home', bottom: 'Home', seasons: ALL,
    render: (p) => (p.season.kind === 'winter' ? <WinterHome {...p} /> : <Home {...p} />),
  },

  {
    key: 'bay', label: 'Bay Schedule', photo: 'mensSim', womenPhoto: 'womensSim', icon: 'calendar', bottom: 'Bay', group: 'Off Season', seasons: WINTER,
    render: (p) => <BaySchedule player={p.player} go={p.go} />,
  },
  {
    key: 'sim-tournament', label: 'Weekly Tournament', photo: 'mensTeam', womenPhoto: 'womensTeam', icon: 'trophy', bottom: 'Tournament', group: 'Off Season', seasons: WINTER,
    render: (p) => <WinterTournaments player={p.player} tournamentId={p.params.tournament} go={p.go} onTeam={p.onTeam} />,
  },
  {
    key: 'sim-combines', label: 'Weekly Combines', photo: 'mensSim', womenPhoto: 'womensSim', icon: 'target', group: 'Off Season', seasons: WINTER,
    render: (p) => <WinterCombines player={p.player} go={p.go} onTeam={p.onTeam} />,
  },
  {
    key: 'courses', label: 'Find a Course', photo: 'yardageBook', womenPhoto: 'womensBunker', icon: 'flag', group: 'Off Season', seasons: WINTER,
    render: () => <CourseLibrary />,
  },

  {
    key: 'individual', label: 'Individual Practice', photo: 'yardageBook', womenPhoto: 'womensBunker', icon: 'flag', group: 'Play',
    render: (p) => <ScoreEntry {...p} start="individual" onExit={() => p.go('home')} />,
  },
  {
    key: 'qualifier', label: 'Qualifier', photo: 'puttingGreen', menPhoto: 'teeShot', womenPhoto: 'womensDrive', icon: 'qualifier', group: 'Play',
    render: (p) => (p.player.role === 'coach'
      ? <QualifierGroups onBack={() => p.go('home')} />
      : <QualifierRound onBack={() => p.go('home')} setBusy={p.setBusy} />),
  },

  {
    key: 'schedule', label: 'Schedule', photo: 'puttingGreen', menPhoto: 'mensRange', womenPhoto: 'womensFinishFull', icon: 'calendar', bottom: 'Schedule', group: 'Season',
    render: (p) => (
      <SeasonCalendar
        player={p.player} seasonId={p.season.id} onTeam={p.onTeam}
        onOpenEvent={(ev) => p.go('results', { event: ev.id })}
        onEdit={['coach', 'captain'].includes(p.player.role) ? (month) => p.go('edit-calendar', { month }) : null}
      />
    ),
  },
  {
    key: 'results', label: 'Tournament Results', photo: 'puttingGreen', menPhoto: 'mensTeam', womenPhoto: 'womensTeam', shade: 'text', icon: 'trophy', bottom: 'Results', group: 'Season',
    render: (p) => (
      <Tournaments
        player={p.player} seasonId={p.season.id} initialEventId={p.params.event} onTeam={p.onTeam}
        onPlayEvent={(ev) => p.go('play-event', { event: ev.id })}
      />
    ),
  },
  {
    key: 'play-event', label: 'Team event', photo: 'puttingGreen', menPhoto: 'carryingBag', womenPhoto: 'womensBunker', hidden: true,
    render: (p) => (
      <ScoreEntry {...p} start="event" eventId={p.params.event} onExit={() => p.go('results')} />
    ),
  },
  {
    key: 'standings', label: 'Standings', photo: 'mensTeam', womenPhoto: 'womensTeam', shade: 'text', icon: 'list', group: 'Season',
    boards: {
      individual: { men: 'readingPutt', women: 'womensDrive' },
      qualifier: { men: 'teeShot', women: 'womensBunker' },
      combine: { men: 'mensWarmup', women: 'womensFinish' },
    },
    render: (p) => <Standings player={p.player} onTeam={p.onTeam} />,
  },

  {
    key: 'program', label: 'The Pre22ure Program', photo: 'puttingGreen', menPhoto: 'mensRange', womenPhoto: 'womensDrive', icon: 'flag', group: 'Improve', seasons: ALL,
    render: (p) => <Program player={p.player} go={p.go} onTeam={p.onTeam} />,
  },
  {
    key: 'training', label: 'Combines & Drills', photo: 'puttingGreen', menPhoto: 'mensWarmup', womenPhoto: 'womensFinish', icon: 'target', group: 'Improve', seasons: ALL,
    render: (p) => <Practice player={p.player} combine={p.params.combine} onTeam={p.onTeam} />,
  },
  {
    key: 'stats', label: 'My Stats', photo: 'puttingGreen', menPhoto: 'readingPutt', womenPhoto: 'fullSwing', icon: 'chart', bottom: 'Stats', group: 'Improve', seasons: ALL,
    render: (p) => <Stats player={p.player} />,
  },
  {
    key: 'profiles', label: 'Player Profiles', photo: 'puttingGreen', menPhoto: 'mensTeam', womenPhoto: 'womensTeam', icon: 'people', group: 'Improve', seasons: ALL,
    render: (p) => <Profiles player={p.player} onTeam={p.onTeam} />,
  },

  {
    key: 'winter-settings', label: 'Off Season Settings', photo: 'mensSim', icon: 'pencil', group: 'Coach tools', roles: ['coach'], seasons: WINTER,
    render: () => <WinterSettings />,
  },
  {
    key: 'edit-calendar', label: 'Edit Calendar', photo: 'puttingGreen', menPhoto: 'mensRange', womenPhoto: 'womensFinishFull', icon: 'calendar', group: 'Coach tools', roles: ['coach', 'captain'],
    render: (p) => (
      <SeasonCalendar
        editing player={p.player} seasonId={p.season.id} initialMonth={p.params.month} onTeam={p.onTeam}
        onOpenEvent={(ev) => p.go('results', { event: ev.id })}
      />
    ),
  },
  {
    key: 'fundraiser', label: 'Fundraiser', photo: 'campus', icon: 'heart', group: 'Coach tools', roles: ['coach'], seasons: ALL,
    render: () => <Fundraiser />,
  },
  {
    key: 'recruiting', label: 'Recruiting', photo: 'campus', icon: 'mail', group: 'Coach tools', roles: ['coach'], seasons: ALL,
    render: (p) => <Recruiting recruitId={p.params.recruit} go={p.go} />,
  },
  {
    key: 'assistant', label: 'Assistant Coach', photo: 'puttingGreen', menPhoto: 'mensRange', womenPhoto: 'womensDrive', icon: 'chart', group: 'Coach tools', roles: ['coach'], seasons: ALL,
    render: (p) => <AssistantCoach onTeam={p.onTeam} />,
  },
  {
    key: 'team', label: 'Team & Live Rounds', photo: 'puttingGreen', menPhoto: 'mensRange', womenPhoto: 'womensDrive', icon: 'people', group: 'Coach tools', roles: ['coach'], seasons: ALL,
    render: (p) => <CoachDashboard onTeam={p.onTeam} />,
  },
  {
    key: 'lineup', label: 'Lineup', photo: 'mensRange', womenPhoto: 'womensDrive', icon: 'list', group: 'Coach tools', roles: ['coach'],
    render: (p) => <Lineup onBack={() => p.go('home')} onTeam={p.onTeam} />,
  },
  {
    key: 'enter-round', label: 'Enter a Round for a Player', photo: 'puttingGreen', menPhoto: 'teeShot', womenPhoto: 'womensDrive', icon: 'pencil', group: 'Coach tools', roles: ['coach'],
    render: (p) => <ScoreEntry {...p} start="for-player" onExit={() => p.go('home')} />,
  },
  {
    key: 'add-course', label: 'Add a Course', icon: 'plus', group: 'Coach tools', roles: ['coach'],
    render: (p) => <CourseSetup onCreated={() => p.go('individual')} />,
  },

  {
    key: 'resume', label: 'Resume round', photo: 'yardageBook', womenPhoto: 'womensBunker', hidden: true,
    render: (p) => <ScoreEntry {...p} start="resume" roundId={p.params.round} onExit={() => p.go('home')} />,
  },
]

export function sectionsFor(player, seasonKind) {
  return SECTIONS.filter((s) =>
    (s.seasons || MAIN).includes(seasonKind) && (!s.roles || s.roles.includes(player.role)))
}
