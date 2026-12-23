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

const StreamPage = lazy(() => import('./pages/StreamPage'))
const AdminPage = lazy(() => import('./pages/AdminPage'))

const DebugStream = import.meta.env.DEV ? lazy(() => import('./pages/DebugStreamPage')) : null

function StreamRoute() {
  const [params] = useSearchParams()
  if (DebugStream && params.has('chat')) {
    return (
      <Suspense fallback={null}>
        <DebugStream />
      </Suspense>
    )
  }
  return <Suspense fallback={null}><StreamPage /></Suspense>
}

function HomeRoute() {
  const [searchParams] = useSearchParams()
  if (searchParams.has('clean')) {
    return <Suspense fallback={null}><StreamPage /></Suspense>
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
        <Route path="/stream" element={<StreamRoute />} />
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
