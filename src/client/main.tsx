import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router'
import './styles.css'
import { Layout } from './ui/Layout'
import { LoginPage } from './ui/LoginPage'
import { HomePage } from './ui/HomePage'
import { PageRoute } from './ui/PageRoute'
import { HistoryPage } from './ui/HistoryPage'
import { SettingsPage } from './ui/settings/SettingsPage'
import { TrashPage } from './ui/TrashPage'
import { FilesPage } from './ui/FilesPage'
import { loadInstance } from './instance'

void loadInstance()

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'p/:id', element: <PageRoute /> },
      { path: 'p/:id/history', element: <HistoryPage /> },
      { path: 'settings/*', element: <SettingsPage /> },
      { path: 'trash', element: <TrashPage /> },
      { path: 'files', element: <FilesPage /> },
    ],
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
