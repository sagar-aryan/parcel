import { createContext, useContext, useEffect, useState, ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'

interface AuthCtx {
  authed: boolean
  email?: string
  /** Owner-chosen display name. Never derived from the email address — a
   *  mailbox is not a name, and "subs.creative.studio" reads badly as one. */
  name?: string
  setName: (n: string) => Promise<void>
  login: (email: string, password: string) => Promise<void>
  logout: () => void
}

const Ctx = createContext<AuthCtx>(null!)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let done = false
    const finish = () => {
      if (!done) {
        done = true
        setReady(true)
      }
    }

    supabase.auth
      .getSession()
      .then(({ data }) => setSession(data.session))
      // A rejected getSession (expired/corrupt refresh token, or the network
      // dying mid-refresh) must still let the app render. Without this the
      // provider returns null forever and the whole page is blank, recoverable
      // only by clearing site data.
      .catch(() => setSession(null))
      .finally(finish)

    // Belt and braces: if the call neither resolves nor rejects, show the app
    // anyway rather than an endless blank screen.
    const bail = window.setTimeout(finish, 5000)

    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s)
      finish()
    })
    return () => {
      window.clearTimeout(bail)
      sub.subscription.unsubscribe()
    }
  }, [])

  const login = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw new Error(error.message)
  }
  const logout = () => {
    supabase.auth.signOut()
  }

  // Stored in Supabase user metadata so it follows the account to any device,
  // rather than living in one browser's localStorage.
  const setName = async (n: string) => {
    const { data, error } = await supabase.auth.updateUser({ data: { display_name: n } })
    if (error) throw new Error(error.message)
    if (data.user) {
      setSession((s) => (s ? ({ ...s, user: data.user } as Session) : s))
    }
  }

  if (!ready) return null // avoid auth flicker on first paint

  return (
    <Ctx.Provider
      value={{
        authed: !!session,
        email: session?.user?.email,
        name: (session?.user?.user_metadata as any)?.display_name || undefined,
        setName,
        login,
        logout,
      }}
    >
      {children}
    </Ctx.Provider>
  )
}

export const useAuth = () => useContext(Ctx)
