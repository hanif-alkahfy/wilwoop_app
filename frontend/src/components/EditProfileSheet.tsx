import { useState } from 'react'
import type { FormEvent } from 'react'
import { api, errorMessage } from '@/lib/api'
import type { Me } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type Props = {
  me: Me
  onClose: () => void
  onSaved: (me: Me) => void
}

const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/

export function EditProfileSheet({ me, onClose, onSaved }: Props) {
  const [name, setName] = useState(me.display_name)
  const [username, setUsername] = useState(me.username ?? '')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)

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

      <div className="sheet-up relative flex max-h-[90dvh] w-full flex-col rounded-t-2xl border-t bg-background shadow-xl md:max-w-md md:rounded-2xl md:border">
        <div className="flex shrink-0 items-center justify-between border-b px-4 py-3">
          <h2 className="text-base font-semibold">Edit profil</h2>
          <Button type="button" variant="ghost" size="sm" className="h-9" onClick={onClose}>
            Batal
          </Button>
        </div>

        <form onSubmit={(event) => void submit(event)} className="space-y-4 overflow-y-auto p-4">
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
    </div>
  )
}
