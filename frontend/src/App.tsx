import {
  BrowserRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useSearchParams,
} from 'react-router-dom'
import { NavBar } from './components/NavBar'
import { lazy, Suspense } from 'react'
import { LandingPage } from './pages/LandingPage'
import { LeaderboardPage } from './pages/LeaderboardPage'
import { PlayPage } from './pages/PlayPage'
import { ProfilePage } from './pages/ProfilePage'
import StreamPage from './pages/StreamPage'

const AdminPage = lazy(() => import('./pages/AdminPage'))

function HomeRoute() {
  const [searchParams] = useSearchParams()
  if (searchParams.has('clean')) {
    return <StreamPage />
  }
  return (
    <>
      <NavBar />
      <LandingPage />
    </>
  )
}

function CompanionLayout() {
  return (
    <>
      <NavBar />
      <Outlet />
    </>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomeRoute />} />
        <Route path="/stream" element={<StreamPage />} />
        <Route element={<CompanionLayout />}>
          <Route path="/play" element={<PlayPage />} />
          <Route path="/leaderboard" element={<LeaderboardPage />} />
          <Route path="/profile/:id" element={<ProfilePage />} />
          <Route path="/admin" element={<Suspense fallback={null}><AdminPage /></Suspense>} />
        </Route>
        <Route path="*" element={<Navigate to="/play" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
