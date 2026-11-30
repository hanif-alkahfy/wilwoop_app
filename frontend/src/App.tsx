import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, api, errorMessage } from '@/lib/api'
import { socket, useSocketStatus } from '@/lib/socket'
import type { Me } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Home } from '@/components/Home'

type Screen = 'loading' | 'login' | 'onboarding' | 'home'

const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/

function App() {
  const [screen, setScreen] = useState<Screen>('loading')
  const [me, setMe] = useState<Me | null>(null)
  const [loginError, setLoginError] = useState<string | null>(null)
  const socketStatus = useSocketStatus()

  useEffect(() => {
    if (socketStatus !== 'expired') return
    socket.disconnect()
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
      if (!(err instanceof ApiError && err.status === 401)) {
        setLoginError(errorMessage(err))
      }
      setMe(null)
      setScreen('login')
    }
  }, [])

  useEffect(() => {
    void checkSession()
  }, [checkSession])

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' })
    } catch {
      // sesi lokal tetap dihapus walaupun server tidak menjawab
    }
    socket.disconnect()
    setMe(null)
    setScreen('login')
  }, [])

  if (screen === 'loading') {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background text-foreground">
        <p role="status" className="text-sm text-muted-foreground">
          Memuat…
        </p>
      </main>
    )
  }

  if (screen === 'login') {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-8 bg-background px-6 py-10 text-foreground">
        <div className="w-full max-w-sm space-y-2 text-center">
          <h1 className="text-3xl font-semibold tracking-tight">wilwoop</h1>
          <p className="text-sm text-muted-foreground">
            Chat sederhana dengan orang yang kamu percaya. Masuk dengan akun Google untuk mulai.
          </p>
        </div>
        <div className="w-full max-w-sm space-y-3">
          <Button asChild size="lg" className="h-11 w-full">
            <a href="/auth/google">Lanjutkan dengan Google</a>
          </Button>
          {loginError ? (
            <div role="alert" className="space-y-2 text-center">
              <p className="text-sm text-destructive">{loginError}</p>
              <Button variant="outline" className="h-11" onClick={() => void checkSession()}>
                Coba lagi
              </Button>
            </div>
          ) : null}
          <p className="text-center text-xs text-muted-foreground">
            Kami hanya memakai nama dan foto profil dari Google.
          </p>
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
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background text-foreground">
        <p role="status" className="text-sm text-muted-foreground">
          Memuat…
        </p>
      </main>
    )
  }

  return <Home me={me} onMeChange={setMe} onLogout={logout} />
}

function Onboarding({ onDone }: { onDone: (me: Me) => void }) {
  const [username, setUsername] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const normalized = username.trim().toLowerCase()
  const preview = normalized || 'username'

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
    <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-6 py-10 text-foreground">
      <form noValidate onSubmit={(event) => void submit(event)} className="w-full max-w-sm space-y-5">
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
            placeholder="mis. hanif_"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={20}
            className="h-11"
            aria-invalid={error ? true : undefined}
            aria-describedby="username-help username-preview"
          />
          <p id="username-help" className="text-xs text-muted-foreground">
            3–20 karakter: huruf kecil a–z, angka, atau garis bawah.
          </p>
          <p id="username-preview" className="text-sm">
            wilwoop/<span className="font-medium break-all">{preview}</span>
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
