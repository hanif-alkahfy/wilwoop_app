import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ChevronRight, UserPlus, UsersRound, X } from 'lucide-react'
import { assetUrl, errorMessage } from '@/lib/api'
import { initials } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Contact } from '@/types'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type Props = {
  open: boolean
  contacts: Contact[] | null
  onClose: () => void
  onPick: (contact: Contact) => void
  onAdd: (username: string) => Promise<string>
}

const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/
const EXIT_MS = 220

const panelClass =
  'relative flex h-[90dvh] w-full flex-col rounded-t-2xl border-t bg-background shadow-xl md:max-w-md md:rounded-2xl md:border'

export function NewChatSheet({ open, contacts, onClose, onPick, onAdd }: Props) {
  const [contactView, setContactView] = useState(false)
  const [closing, setClosing] = useState(false)
  const [closingContact, setClosingContact] = useState(false)
  const [username, setUsername] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (!open) return
    setContactView(false)
    setClosing(false)
    setClosingContact(false)
    setUsername('')
    setNotice(null)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [open])

  const closeAll = () => {
    if (closing) return
    setClosing(true)
    window.setTimeout(onClose, EXIT_MS)
  }

  const closeContact = () => {
    if (closingContact) return
    setClosingContact(true)
    window.setTimeout(() => {
      setContactView(false)
      setClosingContact(false)
    }, EXIT_MS)
  }

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (contactView) closeContact()
      else closeAll()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  if (!open) return null

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const name = username.trim().toLowerCase()
    if (!USERNAME_PATTERN.test(name)) {
      setNotice({
        ok: false,
        text: 'Username 3–20 karakter: huruf kecil, angka, atau garis bawah.',
      })
      return
    }
    setSaving(true)
    setNotice(null)
    try {
      const text = await onAdd(name)
      setNotice({ ok: true, text })
      setUsername('')
    } catch (err) {
      setNotice({ ok: false, text: errorMessage(err) })
    } finally {
      setSaving(false)
    }
  }

  const closeButton = (onClick: () => void) => (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-9 justify-self-end"
      onClick={onClick}
      aria-label="Tutup"
    >
      <X className="size-4" aria-hidden />
    </Button>
  )

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end justify-center md:items-center"
        role="dialog"
        aria-modal="true"
        aria-label="New Chat"
      >
        <div
          className={cn('absolute inset-0 bg-black/60', closing ? 'fade-out' : 'fade-in')}
          onClick={closeAll}
          aria-hidden
        />

        <div className={cn(panelClass, closing ? 'sheet-down' : 'sheet-up')}>
          <div className="grid shrink-0 grid-cols-[2.5rem_1fr_2.5rem] items-center border-b px-2 py-1.5">
            <span />
            <h2 className="text-center text-base font-semibold">New Chat</h2>
            {closeButton(closeAll)}
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
            <button
              type="button"
              onClick={() => setContactView(true)}
              className="flex min-h-16 w-full shrink-0 items-center gap-3 border-b px-4 py-2 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <UserPlus className="size-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">New Contact</span>
                <span className="block truncate text-xs text-muted-foreground">
                  Tambah lewat username
                </span>
              </span>
              <ChevronRight className="size-5 text-muted-foreground" aria-hidden />
            </button>

            <p className="shrink-0 px-4 pt-4 pb-1 text-xs font-medium text-muted-foreground">
              Kontak
            </p>

            {contacts === null ? (
              <p role="status" className="p-4 text-center text-sm text-muted-foreground">
                Memuat kontak…
              </p>
            ) : contacts.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
                <UsersRound className="size-12 text-muted-foreground" aria-hidden />
                <p className="text-sm text-muted-foreground">Belum ada kontak</p>
              </div>
            ) : (
              <ul>
                {contacts.map((contact) => (
                  <li key={contact.id}>
                    <button
                      type="button"
                      onClick={() => onPick(contact)}
                      className="flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none"
                    >
                      <div className="relative shrink-0">
                        <Avatar size="lg">
                          {contact.avatar_url ? (
                            <AvatarImage src={assetUrl(contact.avatar_url)} alt="" />
                          ) : null}
                          <AvatarFallback>{initials(contact.display_name)}</AvatarFallback>
                        </Avatar>
                        {contact.online ? (
                          <span
                            className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-background bg-emerald-500"
                            aria-hidden
                          />
                        ) : null}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{contact.display_name}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {contact.online ? 'online' : 'offline'}
                          {contact.username ? ` · @${contact.username}` : ''}
                        </p>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {contactView ? (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center md:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="New Contact"
        >
          <div
            className={cn(
              'absolute inset-0 bg-black/60',
              closingContact ? 'fade-out' : 'fade-in',
            )}
            onClick={closeContact}
            aria-hidden
          />

          <div className={cn(panelClass, closingContact ? 'sheet-down' : 'sheet-up')}>
            <div className="grid shrink-0 grid-cols-[2.5rem_1fr_2.5rem] items-center border-b px-2 py-1.5">
              <span />
              <h2 className="text-center text-base font-semibold">New Contact</h2>
              {closeButton(closeContact)}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
              <form onSubmit={(event) => void submit(event)} className="space-y-3 p-4">
                <label htmlFor="new-contact-username" className="text-sm font-medium">
                  Username
                </label>
                <div className="flex gap-2">
                  <Input
                    id="new-contact-username"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    autoFocus
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    maxLength={20}
                    className="h-11 min-w-0 flex-1"
                  />
                  <Button type="submit" className="h-11 shrink-0" disabled={saving}>
                    {saving ? 'Mengirim…' : 'Invite'}
                  </Button>
                </div>
                {notice ? (
                  <p
                    role={notice.ok ? 'status' : 'alert'}
                    className={
                      notice.ok ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'
                    }
                  >
                    {notice.text}
                  </p>
                ) : null}
              </form>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
