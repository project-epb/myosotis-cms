import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router'
import './styles.css'
import { Layout } from './ui/Layout'
import { LoginPage } from './ui/LoginPage'
import { HomePage } from './ui/HomePage'
import { PageRoute } from './ui/PageRoute'
import { HistoryPage } from './ui/HistoryPage'
import { GraphPage } from './ui/graph/GraphPage'
import { SettingsPage } from './ui/settings/SettingsPage'
import { FilesPage } from './ui/FilesPage'
import { RecentChangesPage } from './ui/RecentChangesPage'
import { boot } from './boot'
import { loadInstance } from './instance'
import { startFromCopy } from './pageCache'
import { TRASH_PATH } from './ui/settings/nav'
import { UpdateModal } from './ui/UpdateModal'
import { ConsentPage } from './ui/ConsentPage'
import { CopyPage } from './ui/CopyPage'
import { ReauthModal } from './ui/Reauth'
import { RefusedNote } from './ui/ReadOnlyNotice'
import { applySafeModeParam } from '@/shared/safe-mode'

applySafeModeParam(location.search)
// Before React renders, so it goes out together with the page's own request.
if (location.pathname === '/login') void loadInstance()
else boot().catch(() => {})
const opened = /^\/p\/([0-9A-Z]{26})$/.exec(location.pathname)?.[1]
// Renders without waiting for the server: this takes a few ms, and is cut short when it does not.
if (opened) await startFromCopy(opened)

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'p/:id', element: <PageRoute /> },
      { path: 'p/:id/history', element: <HistoryPage /> },
      { path: 'p/:id/graph', element: <GraphPage /> },
      { path: 'copy/:id', element: <CopyPage /> },
      { path: 'settings/*', element: <SettingsPage /> },
      // Old address; the trash is a settings tab now.
      { path: 'trash', element: <Navigate to={TRASH_PATH} replace /> },
      { path: 'files', element: <FilesPage /> },
      { path: 'recent', element: <RecentChangesPage /> },
      // OAuth consent: inside the app, so choosing a page to share can search the tree.
      { path: 'oauth/consent', element: <ConsentPage /> },
    ],
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
    <UpdateModal />
    <ReauthModal /><RefusedNote />
  </StrictMode>,
)
