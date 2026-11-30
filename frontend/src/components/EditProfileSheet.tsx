import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import { api, assetUrl, errorMessage } from '@/lib/api'
import { initials } from '@/lib/format'
import type { Me } from '@/types'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type Props = {
  me: Me
  onClose: () => void
  onMeChange: (me: Me) => void
  onSaved: (me: Me) => void
}

const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/
const MAX_AVATAR = 5 << 20
const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp']

export function EditProfileSheet({ me, onClose, onMeChange, onSaved }: Props) {
  const [name, setName] = useState(me.display_name)
  const [username, setUsername] = useState(me.username ?? '')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarError, setAvatarError] = useState<string | null>(null)
  const [photoOpen, setPhotoOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!photoOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPhotoOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [photoOpen])

  const pickAvatar = async (file: File | undefined) => {
    if (!file) return
    if (file.size > MAX_AVATAR) {
      setAvatarError('Foto maksimal 5 MB.')
      return
    }
    if (!AVATAR_TYPES.includes(file.type)) {
      setAvatarError('Format harus JPG, PNG, atau WebP.')
      return
    }

    setAvatarBusy(true)
    setAvatarError(null)
    try {
      const form = new FormData()
      form.append('avatar', file)
      const updated = await api<Me>('/me/avatar', { method: 'POST', body: form })
      onMeChange(updated)
    } catch (err) {
      setAvatarError(errorMessage(err))
    } finally {
      setAvatarBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const removeAvatar = async () => {
    setAvatarBusy(true)
    setAvatarError(null)
    try {
      const updated = await api<Me>('/me/avatar', { method: 'DELETE' })
      onMeChange(updated)
    } catch (err) {
      setAvatarError(errorMessage(err))
    } finally {
      setAvatarBusy(false)
    }
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmedName = name.trim()
    const trimmedUser = username.trim().toLowerCase()
    if (trimmedName.length === 0) {
      setNotice({ ok: false, text: 'Nama tidak boleh kosong.' })
      return
    }
    if (trimmedUser !== '' && !USERNAME_PATTERN.test(trimmedUser)) {
      setNotice({
        ok: false,
        text: 'Username 3–20 karakter: huruf kecil, angka, atau garis bawah.',
      })
      return
    }

    setSaving(true)
    setNotice(null)
    try {
      let updated = me
      if (trimmedName !== me.display_name) {
        updated = await api<Me>('/me/name', {
          method: 'POST',
          body: JSON.stringify({ display_name: trimmedName }),
        })
      }
      if (trimmedUser !== '' && trimmedUser !== me.username) {
        updated = await api<Me>('/me/username', {
          method: 'POST',
          body: JSON.stringify({ username: trimmedUser }),
        })
      }
      onSaved(updated)
      onClose()
    } catch (err) {
      setNotice({ ok: false, text: errorMessage(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center md:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Edit profil"
    >
      <div className="fade-in absolute inset-0 bg-black/60" onClick={onClose} aria-hidden />

      <div className="sheet-up relative flex h-[90dvh] w-full flex-col rounded-t-2xl border-t bg-background shadow-xl md:max-w-md md:rounded-2xl md:border">
        <div className="flex shrink-0 items-center justify-between border-b px-4 py-3">
          <h2 className="text-base font-semibold">Edit profil</h2>
          <Button type="button" variant="ghost" size="sm" className="h-9" onClick={onClose}>
            Batal
          </Button>
        </div>

        <form onSubmit={(event) => void submit(event)} className="space-y-4 overflow-y-auto p-4">
          <div className="flex flex-col items-center gap-2">
            <Avatar size="lg" className="size-28" style={{ width: '7rem', height: '7rem' }}>
              {me.avatar_url ? <AvatarImage src={assetUrl(me.avatar_url)} alt="" /> : null}
              <AvatarFallback className="text-3xl">
                {initials(me.display_name)}
              </AvatarFallback>
            </Avatar>
            <button
              type="button"
              onClick={() => setPhotoOpen(true)}
              disabled={avatarBusy}
              className="min-h-9 rounded-md px-2 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60"
            >
              {avatarBusy ? 'Mengunggah…' : 'Edit photo'}
            </button>
            <p className="text-center text-xs text-muted-foreground">
              JPG, PNG, atau WebP, maksimal 5 MB.
            </p>
            {avatarError ? (
              <p role="alert" className="text-center text-xs text-destructive">
                {avatarError}
              </p>
            ) : null}
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(event) => void pickAvatar(event.target.files?.[0])}
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="edit-name" className="text-sm font-medium">
              Nama
            </label>
            <Input
              id="edit-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={60}
              className="h-11"
            />
            <p className="text-xs text-muted-foreground">
              Nama ini tidak akan ditimpa saat login Google berikutnya.
            </p>
          </div>

          <div className="space-y-2">
            <label htmlFor="edit-username" className="text-sm font-medium">
              Username
            </label>
            <Input
              id="edit-username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="mis. hanif_"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={20}
              className="h-11"
            />
            <p className="text-xs text-muted-foreground">
              3–20 karakter: huruf kecil, angka, atau garis bawah.
            </p>
          </div>

          {notice ? (
            <p
              role={notice.ok ? 'status' : 'alert'}
              className={notice.ok ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}
            >
              {notice.text}
            </p>
          ) : null}

          <Button type="submit" className="h-11 w-full" disabled={saving}>
            {saving ? 'Menyimpan…' : 'Simpan'}
          </Button>
        </form>
      </div>

      {photoOpen ? (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center md:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="Edit photo"
        >
          <div
            className="fade-in absolute inset-0 bg-black/60"
            onClick={() => setPhotoOpen(false)}
            aria-hidden
          />

          <div className="sheet-up relative w-full rounded-t-2xl border-t bg-background pb-[env(safe-area-inset-bottom)] shadow-xl md:max-w-sm md:rounded-2xl md:border">
            <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-muted" aria-hidden />
            <ul className="py-1">
              <li>
                <button
                  type="button"
                  onClick={() => {
                    setPhotoOpen(false)
                    fileRef.current?.click()
                  }}
                  className="flex min-h-14 w-full items-center gap-3 px-5 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none"
                >
                  <span className="min-w-0 flex-1 text-sm font-medium">Choose photo</span>
                  <ImagePlus className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              </li>
              <li>
                <button
                  type="button"
                  disabled={!me.avatar_url || avatarBusy}
                  onClick={() => {
                    setPhotoOpen(false)
                    void removeAvatar()
                  }}
                  className="flex min-h-14 w-full items-center gap-3 px-5 text-left text-destructive transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none disabled:cursor-not-allowed disabled:text-muted-foreground disabled:hover:bg-transparent"
                >
                  <span className="min-w-0 flex-1 text-sm font-medium">Delete photo</span>
                  <Trash2 className="size-5 shrink-0" aria-hidden />
                </button>
              </li>
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  )
}
