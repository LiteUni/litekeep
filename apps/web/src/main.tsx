import { render } from '@solidjs/web'
import { installClientErrorTracking } from '@/session'
import { App } from './app'
import './styles/globals.css'

installClientErrorTracking()

const rootEl = document.getElementById('root')
if (rootEl) {
  render(() => <App />, rootEl)
}
