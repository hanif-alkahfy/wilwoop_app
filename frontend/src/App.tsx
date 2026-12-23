import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, api, errorMessage } from '@/lib/api'
import { clearToken } from '@/lib/auth'
import { socket, useSocketStatus } from '@/lib/socket'
import type { Me } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LoginForm } from '@/components/login-form'
import { Home } from '@/components/Home'

type Screen = 'loading' | 'login' | 'onboarding' | 'home'

const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/

function App() {
  const [screen, setScreen] = useState<Screen>('loading')
  const [me, setMe] = useState<Me | null>(null)
  const [loginError, setLoginError] = useState<string | null>(null)
  const [devUsername, setDevUsername] = useState('')
  const [devSaving, setDevSaving] = useState(false)
  const [devError, setDevError] = useState<string | null>(null)
  const socketStatus = useSocketStatus()

  useEffect(() => {
    if (socketStatus !== 'expired') return
    socket.disconnect()
    clearToken()
    setMe(null)
    setLoginError('Sesi berakhir. Masuk lagi dengan Google.')
    setScreen('login')
  }, [socketStatus])

  const checkSession = useCallback(async () => {
    setScreen('loading')
    setLoginError(null)
    try {
      const data = await api<Me>('/me')
      setMe(data)
      setScreen(data.has_username ? 'home' : 'onboarding')
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearToken()
      } else {
        setLoginError(errorMessage(err))
      }
      setMe(null)
      setScreen('login')
    }
  }, [])

  useEffect(() => {
    void checkSession()
  }, [checkSession])

  // Splash dari index.html dilepas setelah React sempat tampil.
  useEffect(() => {
    document.getElementById('splash')?.remove()
  }, [])

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' })
    } catch {
      // sesi lokal tetap dihapus walaupun server tidak menjawab
    }
    clearToken()
    socket.disconnect()
    setMe(null)
    setScreen('login')
  }, [])

  // Login tanpa Google untuk dev/LAN; backend hanya membuka /auth/dev kalau DEV_LOGIN=true.
  const devLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setDevSaving(true)
    setDevError(null)
    try {
      await api('/auth/dev', {
        method: 'POST',
        body: JSON.stringify({ username: devUsername.trim().toLowerCase() }),
      })
      await checkSession()
    } catch (err) {
      setDevError(errorMessage(err))
    } finally {
      setDevSaving(false)
    }
  }

  if (screen === 'loading') {
    return <LoadingScreen />
  }

  if (screen === 'login') {
    return (
      <main className="flex h-full flex-col overflow-y-auto bg-muted p-6 md:p-10">
        <div className="m-auto flex w-full max-w-sm flex-col gap-6">
          <div className="flex items-center gap-2 self-center font-medium">
            <img src="/icon.svg" alt="" className="size-8 rounded-full" />
            wilwoop
          </div>
          <LoginForm />
          {import.meta.env.DEV ? (
            <form
              onSubmit={(event) => void devLogin(event)}
              className="space-y-2 border-t pt-4"
            >
              <p className="text-xs text-muted-foreground">
                Login lokal (DEV_LOGIN): masuk sebagai username yang sudah ada, tanpa Google.
              </p>
              <div className="flex gap-2">
                <Input
                  value={devUsername}
                  onChange={(event) => setDevUsername(event.target.value)}
                  placeholder="username"
                  aria-label="Username untuk login lokal"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={20}
                  className="h-11"
                />
                <Button
                  type="submit"
                  variant="outline"
                  className="h-11 shrink-0"
                  disabled={devSaving}
                >
                  {devSaving ? 'Masuk…' : 'Masuk'}
                </Button>
              </div>
              {devError ? (
                <p role="alert" className="text-xs text-destructive">
                  {devError}
                </p>
              ) : null}
            </form>
          ) : null}
          {loginError ? (
            <div role="alert" className="space-y-2 text-center">
              <p className="text-sm text-destructive">{loginError}</p>
              <Button variant="outline" className="h-11" onClick={() => void checkSession()}>
                Coba lagi
              </Button>
            </div>
          ) : null}
        </div>
      </main>
    )
  }

  if (screen === 'onboarding') {
    return (
      <Onboarding
        onDone={(user) => {
          setMe(user)
          setScreen('home')
        }}
      />
    )
  }

  if (!me) {
    return <LoadingScreen />
  }

  return <Home me={me} onMeChange={setMe} onLogout={logout} />
}

function LoadingScreen() {
  return (
    <main className="flex h-full flex-col items-center justify-center gap-4 bg-background text-foreground">
      <img src="/icon.svg" alt="" className="size-24" />
      <div className="text-center">
        <p className="text-lg font-semibold tracking-tight">Willwoop</p>
        <p role="status" className="text-sm text-muted-foreground">
          Memuat…
        </p>
      </div>
    </main>
  )
}

function Onboarding({ onDone }: { onDone: (me: Me) => void }) {
  const [username, setUsername] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const normalized = username.trim().toLowerCase()

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!USERNAME_PATTERN.test(normalized)) {
      setError('Username 3–20 karakter: huruf kecil a–z, angka, atau garis bawah.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const data = await api<Me>('/me/username', {
        method: 'POST',
        body: JSON.stringify({ username: normalized }),
      })
      onDone(data)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="flex h-full flex-col overflow-y-auto bg-background px-6 py-10 text-foreground">
      <form noValidate onSubmit={(event) => void submit(event)} className="m-auto w-full max-w-sm space-y-5">
        <div className="space-y-2 text-center">
          <h1 className="text-2xl font-semibold tracking-tight">Pilih username</h1>
          <p className="text-sm text-muted-foreground">
            Username ini yang kamu bagikan ke kontak supaya mereka bisa menambahkanmu.
          </p>
        </div>

        <div className="space-y-2">
          <label htmlFor="username" className="text-sm font-medium">
            Username
          </label>
          <Input
            id="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={20}
            className="h-11"
            aria-invalid={error ? true : undefined}
            aria-describedby="username-help"
          />
          <p id="username-help" className="text-xs text-muted-foreground">
            3–20 karakter: huruf kecil a–z, angka, atau garis bawah.
          </p>
        </div>

        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}

        <Button type="submit" className="h-11 w-full" disabled={saving}>
          {saving ? 'Menyimpan…' : 'Simpan username'}
        </Button>
      </form>
    </main>
  )
}

export default App
