import type { RouteDefinition, RouteSectionProps } from '@/router'
import type { JSX } from '@solidjs/web'
import type { Component } from 'solid-js'
import { lazy, Loading, Show } from 'solid-js'
import { Button, EmptyState, Spinner, Toaster } from '@/components/ui'
import {
  CheckEmailPage,
  ForgotPasswordPage,
  InviteAcceptPage,
  LogoutPage,
  ResetPasswordPage,
  SignInPage,
  SignUpPage,
  VerifyEmailPage,
} from '@/features/auth'
import { ArchivePage, BookmarkDetailPage, BookmarksHomePage, FavouritesPage, ReaderPage } from '@/features/bookmarks'
import {
  CleanupsPage,
  FeedDetailPage,
  FeedsPage,
  HighlightsPage,
  ListDetailPage,
  ListsPage,
  PublicListPage,
  TagDetailPage,
  TagsPage,
  WrappedPage,
} from '@/features/collections'
import { SearchPage } from '@/features/search'
import { AppShell } from '@/features/shell'
import { I18nProvider, useTranslation } from '@/i18n/i18n'
import { A, Navigate, Router } from '@/router'
import {
  AuthSessionProvider,
  ClientConfigProvider,
  ThemeProvider,
  useAuthSession,
  UserSettingsProvider,
} from '@/session'

const SettingsPage = lazy(async () => import('@/features/settings').then(mod => ({ default: mod.SettingsPage })))
const AdminPage = lazy(async () => import('@/features/admin').then(mod => ({ default: mod.AdminPage })))

function PageLoadingFallback(): JSX.Element {
  return (
    <div class="flex min-h-dvh items-center justify-center bg-bg">
      <Spinner size="lg" />
    </div>
  )
}

function LazyRoute(LazyComponent: Component): Component {
  return () => (
    <Loading fallback={<PageLoadingFallback />}>
      <LazyComponent />
    </Loading>
  )
}

function RootRedirect(): JSX.Element {
  const { isAuthenticated, isLoading } = useAuthSession()
  return (
    <Show when={!isLoading()} fallback={<PageLoadingFallback />}>
      <Navigate to={isAuthenticated() ? '/dashboard/bookmarks' : '/signin'} replace />
    </Show>
  )
}

function AdminGuard(props: { children: JSX.Element }): JSX.Element {
  const { isAdmin, isLoading } = useAuthSession()
  return (
    <Show when={!isLoading()} fallback={<Spinner size="md" />}>
      <Show when={isAdmin()} fallback={<Navigate to="/dashboard/bookmarks" replace />}>
        {props.children}
      </Show>
    </Show>
  )
}

function NotFoundPage(): JSX.Element {
  const { t } = useTranslation()
  return (
    <div class="flex min-h-[60dvh] items-center justify-center px-4">
      <EmptyState
        title={t('common.page_not_found')}
        description={t('common.page_not_found_description')}
        action={
          <A href="/dashboard/bookmarks">
            <Button variant="primary">{t('actions.go_home')}</Button>
          </A>
        }
      />
    </div>
  )
}

function AuthenticatedLayout(props: RouteSectionProps): JSX.Element {
  return <AppShell>{props.children}</AppShell>
}

const SettingsRoute = LazyRoute(SettingsPage)
const AdminRoute = LazyRoute(AdminPage)

function AdminRouteGuard(): JSX.Element {
  return (
    <AdminGuard>
      <AdminRoute />
    </AdminGuard>
  )
}

const appRoutes: RouteDefinition[] = [
  { path: '/', component: RootRedirect },
  { path: '/signin', component: SignInPage },
  { path: '/signup', component: SignUpPage },
  { path: '/forgot-password', component: ForgotPasswordPage },
  { path: '/reset-password', component: ResetPasswordPage },
  { path: '/check-email', component: CheckEmailPage },
  { path: '/verify-email', component: VerifyEmailPage },
  { path: '/invite/:token', component: InviteAcceptPage },
  { path: '/logout', component: LogoutPage },
  { path: '/public/lists/:listId', component: PublicListPage },
  {
    path: '/reader',
    component: AuthenticatedLayout,
    children: [{ path: '/:bookmarkId', component: ReaderPage }],
  },
  {
    path: '/dashboard',
    component: AuthenticatedLayout,
    children: [
      { path: '/', component: () => <Navigate to="/dashboard/bookmarks" replace /> },
      { path: '/bookmarks', component: BookmarksHomePage },
      { path: '/bookmarks/:bookmarkId', component: BookmarkDetailPage },
      { path: '/bookmarks/:bookmarkId/reader', component: ReaderPage },
      { path: '/favourites', component: FavouritesPage },
      { path: '/archive', component: ArchivePage },
      { path: '/search', component: SearchPage },
      { path: '/lists', component: ListsPage },
      { path: '/lists/:listId', component: ListDetailPage },
      { path: '/tags', component: TagsPage },
      { path: '/tags/:tagId', component: TagDetailPage },
      { path: '/highlights', component: HighlightsPage },
      { path: '/feeds', component: FeedsPage },
      { path: '/feeds/:feedId', component: FeedDetailPage },
      { path: '/cleanups', component: CleanupsPage },
      { path: '/wrapped', component: WrappedPage },
    ],
  },
  { path: '/settings', component: SettingsRoute },
  { path: '/settings/*', component: SettingsRoute },
  { path: '/admin', component: AdminRouteGuard },
  { path: '/admin/*', component: AdminRouteGuard },
  { path: '/*', component: NotFoundPage },
]

export function App(props: { initialUrl?: string }): JSX.Element {
  return (
    <I18nProvider>
      <ThemeProvider>
        <ClientConfigProvider>
          <AuthSessionProvider>
            <UserSettingsProvider>
              <Router routes={appRoutes} initialUrl={props.initialUrl}>
                <Toaster />
              </Router>
            </UserSettingsProvider>
          </AuthSessionProvider>
        </ClientConfigProvider>
      </ThemeProvider>
    </I18nProvider>
  )
}
