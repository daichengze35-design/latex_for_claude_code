import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles/terminal.css'

/**
 * Apply the resolved theme before React's first render.
 *
 * This runs at module scope rather than in an effect so the very first paint
 * is already the right colour. The synchronous IPC call behind it is the one
 * place a blocking call is justified — an async version would render one
 * frame in the wrong theme, which is exactly the flash we are avoiding.
 */
try {
  const theme = window.api.system.initialTheme()
  document.documentElement.setAttribute('data-theme', theme)
  document.documentElement.style.colorScheme = theme
} catch {
  document.documentElement.setAttribute('data-theme', 'dark')
}

const container = document.getElementById('root')
if (!container) throw new Error('Root container missing from index.html')

createRoot(container).render(<App />)
