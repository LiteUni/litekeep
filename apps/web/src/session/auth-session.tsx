import type { ZWhoAmIUser } from '@/api'
import type { JSX } from '@solidjs/web'
import type { Accessor } from 'solid-js'
import { createContext, createSignal, onSettled, useContext } from 'solid-js'
import { authApi, clearQueryCache, onApiUnauthorized, usersApi } from '@/api'

export interface AuthSessionContextValue {
  user: Accessor<ZWhoAmIUser | null>
  isLoading: Accessor<boolean>
  isAuthenticated: Accessor<boolean>
  isAdmin: Accessor<boolean>
  refreshSession: () => Promise<ZWhoAmIUser | null>
  setUser: (user: ZWhoAmIUser | null) => void
  signOut: () => Promise<void>
}

const AuthSessionContext = createContext<AuthSessionContextValue>()

export function AuthSessionProvider(props: { initialUser?: ZWhoAmIUser | null; children: JSX.Element }): JSX.Element {
  const [user, setUser] = createSignal<ZWhoAmIUser | null>(props.initialUser ?? null)
  const [isLoading, setIsLoading] = createSignal(props.initialUser === undefined)

  async function refreshSession(): Promise<ZWhoAmIUser | null> {
    setIsLoading(true)
    try {
      const sessionRes = await authApi.getSession()
      if (!sessionRes) {
        setUser(null)
        return null
      }
      try {
        const whoami = await usersApi.me()
        setUser(whoami)
        return whoami
      } catch {
        const fallbackUser: ZWhoAmIUser = {
          id: sessionRes.user.id,
          name: sessionRes.user.name,
          email: sessionRes.user.email,
          image: sessionRes.user.image,
          localUser: true,
          role: sessionRes.user.role,
        }
        setUser(fallbackUser)
        return fallbackUser
      }
    } catch {
      setUser(null)
      return null
    } finally {
      setIsLoading(false)
    }
  }

  async function signOut(): Promise<void> {
    try {
      await authApi.signOut()
    } finally {
      clearQueryCache()
      setUser(null)
    }
  }

  onSettled(() => {
    const offUnauthorized = onApiUnauthorized(() => {
      setUser(null)
    })
    if (props.initialUser === undefined) {
      void refreshSession()
    }
    return offUnauthorized
  })

  const isAuthenticated = () => user() !== null
  const isAdmin = () => user()?.role === 'admin'

  return (
    <AuthSessionContext
      value={{
        user,
        isLoading,
        isAuthenticated,
        isAdmin,
        refreshSession,
        setUser,
        signOut,
      }}
    >
      {props.children}
    </AuthSessionContext>
  )
}

export function useAuthSession(): AuthSessionContextValue {
  return useContext(AuthSessionContext)
}
