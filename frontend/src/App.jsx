import { lazy, Suspense } from 'react'
import { Routes, Route, useLocation } from 'react-router-dom'
import SignedInApp from './shell/SignedInApp.jsx'
import Backdrop from './shell/Backdrop.jsx'
import Leaderboard from './pages/Leaderboard.jsx'
import Athletics from './pages/Athletics.jsx'
import Header from './components/Header.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import { fonts } from './theme.js'

// The fundraiser page has its own small entry, give.html (see vercel.json). This
// copy covers `npm run dev`, and phones whose installed app answers for the site.
const GivePage = lazy(() => import('./give/GivePage.jsx'))

export default function App() {
  const { pathname } = useLocation()
  if (pathname.startsWith('/give/')) {
    return <div style={{ fontFamily: fonts.body }}><ErrorBoundary><Suspense><GivePage /></Suspense></ErrorBoundary></div>
  }
  const isPublicPage = pathname !== '/' // no-login links

  return (
    <div style={{ fontFamily: fonts.body, minHeight: '100vh', position: 'relative' }}>
      {isPublicPage && <Backdrop />}

      <div style={{ position: 'relative' }}>
        {isPublicPage && <Header />}
        <ErrorBoundary>
          <Routes>
            {/* Players use this, installed to their home screen */}
            <Route path="/" element={<SignedInApp />} />

            {/* Public, no-login family link, created from an event in the Tournaments tab */}
            <Route path="/t/:slug" element={<Leaderboard />} />

            {/* No-login, read-only athletic department link, created from Player Profiles */}
            <Route path="/athletics/:token" element={<Athletics />} />
          </Routes>
        </ErrorBoundary>
      </div>
    </div>
  )
}
