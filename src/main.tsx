import {StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
import './styles/app.css'
import App from './App'
import {bootstrap} from './boot'
import {prepareIdentityStorage} from './lib/identity'
import {settings} from './lib/settings'

// Apply the saved theme before the first paint so there's no light flash while React mounts.
{
  const s = settings.get()
  const el = document.documentElement
  el.dataset.theme = s.theme
  const dark = s.theme === 'amoled' || s.theme === 'aurora' || s.scheme === 'dark' || (s.scheme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  if (dark) el.dataset.dark = ''
  el.style.setProperty('--accent', s.accent)
}

// Identity must be decrypted/migrated before bootstrap creates spaces from pair secrets.
const mount = async () => {
  await prepareIdentityStorage()
  bootstrap()
  if (import.meta.env.DEV) import('./lib/nav').then(({openRoute}) => Object.assign(window, {__onepairOpenRoute: openRoute}))
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}

void mount().catch(error => {
  console.error('OnePair could not unlock local identity storage', error)
  const root = document.getElementById('root')
  if (root) root.textContent = 'OnePair could not safely open its local identity. Your stored data has been preserved. Please restart the app or restore an encrypted backup.'
})
