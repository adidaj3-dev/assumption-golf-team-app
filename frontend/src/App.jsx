import { Routes, Route, useLocation } from 'react-router-dom'
import SignedInApp from './shell/SignedInApp.jsx'
import Backdrop from './shell/Backdrop.jsx'
import Leaderboard from './pages/Leaderboard.jsx'
import Header from './components/Header.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import { fonts } from './theme.js'

export default function App() {
  const isPublicPage = useLocation().pathname !== '/' // no-login links

  return (
    <div style={{ fontFamily: fonts.body, minHeight: '100vh', position: 'relative' }}>
      {isPublicPage && <Backdrop dim />}

      <div style={{ position: 'relative' }}>
        {isPublicPage && <Header />}
        <ErrorBoundary>
          <Routes>
            {/* Players use this, installed to their home screen */}
            <Route path="/" element={<SignedInApp />} />

            {/* Public, no-login link you send out per tournament, e.g. /t/fall-invite-2026 */}
            <Route path="/t/:slug" element={<Leaderboard />} />
          </Routes>
        </ErrorBoundary>
      </div>
    </div>
  )
}
