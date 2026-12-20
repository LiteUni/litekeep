import type { RouterHistory } from '@solidjs/router'
import { createRouter, defineRoute, defineRoutes, hashHistory } from '@solidjs/router'
import { render } from '@solidjs/web'
import { Layout } from './components/layout'
import { BookmarkDeletedPage } from './pages/bookmark-deleted-page'
import { BookmarkSavedPage } from './pages/bookmark-saved-page'
import { OptionsPage } from './pages/options-page'
import { SavePage } from './pages/save-page'
import { ServerAddressPage } from './pages/server-address-page'
import { SignInPage } from './pages/sign-in-page'
import { SettingsProvider } from './storage/settings'
import { ThemeProvider } from './utils/theme'
import './index.css'

function normalizeHashPath(raw: string): string {
  if (raw === '' || raw === '/') {
    return '/'
  }
  return raw.startsWith('/') ? raw : `/${raw}`
}

function createExtensionHashHistory(): RouterHistory {
  const base = hashHistory()
  return {
    ...base,
    get: () => {
      const current = base.get()
      return typeof current === 'string'
        ? normalizeHashPath(current)
        : { ...current, value: normalizeHashPath(current.value) }
    },
  }
}

const routes = defineRoutes([
  { path: '/', component: SavePage },
  { path: '/server', component: ServerAddressPage },
  { path: '/signin', component: SignInPage },
  { path: '/options', component: OptionsPage },
  { path: '/bookmarkdeleted', component: BookmarkDeletedPage },
  defineRoute({
    path: '/bookmark/:bookmarkId',
    component: props => <BookmarkSavedPage bookmarkId={props.params.bookmarkId} />,
  }),
  { path: '/*', component: SavePage },
])

const AppRouter = createRouter({
  routes,
  history: createExtensionHashHistory(),
})

/**
 * Root extension application wiring providers and `@solidjs/router` hash routes
 */
export function ExtensionApp() {
  return (
    <SettingsProvider>
      <ThemeProvider>
        <AppRouter>{props => <Layout>{props.children}</Layout>}</AppRouter>
      </ThemeProvider>
    </SettingsProvider>
  )
}

const rootEl = document.getElementById('root')
if (rootEl !== null) {
  render(() => <ExtensionApp />, rootEl)
}
