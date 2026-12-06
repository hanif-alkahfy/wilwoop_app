import { useEffect, useState } from 'react'
import { Check, ChevronDown, Plus, X } from 'lucide-react'
import { api, errorMessage } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { ProfileNote } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const NOTE_EMOJIS = ['😀', '😄', '😎', '🥳', '❤️', '🔥', '✨', '🎵', '☕', '🌙', '🐱', '⚽']
const DEFAULT_EMOJI = '😀'

// Ambil grapheme emoji terakhir yang diketik (termasuk emoji multi-codepoint).
function pickEmoji(value: string): string | null {
  const segments = new Intl.Segmenter().segment(value)
  const emoji = [...segments]
    .map((part) => part.segment)
    .filter((part) => /\p{Extended_Pictographic}/u.test(part))
    .pop()
  return emoji ?? null
}

type Props = {
  open: boolean
  note: ProfileNote | null
  onClose: () => void
  onSaved: (note: ProfileNote | null) => void
}

export function NoteSheet({ open, note, onClose, onSaved }: Props) {
  const [emoji, setEmoji] = useState(DEFAULT_EMOJI)
  const [customOpen, setCustomOpen] = useState(false)
  const [customValue, setCustomValue] = useState('')
  const [body, setBody] = useState('')
  const [hours, setHours] = useState(24)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setEmoji(note?.emoji ?? DEFAULT_EMOJI)
    setCustomOpen(false)
    setCustomValue('')
    setBody(note?.body ?? '')
    setHours(24)
    setBusy(false)
    setError(null)
  }, [open, note])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const customEmoji = !NOTE_EMOJIS.includes(emoji)

  const save = async () => {
    const text = body.trim()
    if (!text || busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await api<ProfileNote>('/me/note', {
        method: 'PUT',
        body: JSON.stringify({ emoji, body: text, hours }),
      })
      onSaved(res)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await api('/me/note', { method: 'DELETE' })
      onSaved(null)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center md:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Notes"
    >
      <div className="fade-in absolute inset-0 bg-black/60" onClick={onClose} aria-hidden />

      <div className="sheet-up relative flex h-[80dvh] w-full flex-col rounded-t-2xl border-t bg-background pb-[env(safe-area-inset-bottom)] shadow-xl md:max-w-sm md:rounded-2xl md:border">
        <div className="flex items-center justify-between border-b px-2 py-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-9"
            onClick={onClose}
            aria-label="Tutup"
          >
            <X className="size-4" aria-hidden />
          </Button>
          <p className="text-sm font-semibold">Notes</p>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-9"
            onClick={() => void save()}
            disabled={busy || body.trim() === ''}
            aria-label="Simpan notes"
          >
            <Check className="size-5" aria-hidden />
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <Input
            value={body}
            onChange={(event) => setBody(event.target.value)}
            maxLength={80}
            placeholder="Tulis notes…"
            aria-label="Isi notes"
            className="h-11"
          />

          <div className="grid grid-cols-7 gap-1">
            {NOTE_EMOJIS.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setEmoji(item)
                  setCustomOpen(false)
                }}
                aria-pressed={emoji === item}
                aria-label={`Pilih emoji ${item}`}
                className={cn(
                  'flex size-9 items-center justify-center rounded-full text-lg transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
                  emoji === item ? 'bg-primary/20 ring-2 ring-primary' : 'hover:bg-muted',
                )}
              >
                {item}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setCustomOpen((prev) => !prev)}
              aria-pressed={customEmoji}
              aria-label="Emoji lain"
              className={cn(
                'flex size-9 items-center justify-center rounded-full border border-dashed text-lg transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
                customEmoji
                  ? 'border-transparent bg-primary/20 ring-2 ring-primary'
                  : 'border-border text-muted-foreground hover:bg-muted',
              )}
            >
              {customEmoji ? emoji : <Plus className="size-4" aria-hidden />}
            </button>
          </div>

          {customOpen ? (
            <Input
              value={customValue}
              onChange={(event) => {
                setCustomValue(event.target.value)
                const next = pickEmoji(event.target.value)
                if (next) setEmoji(next)
              }}
              maxLength={16}
              placeholder="Ketik/pilih emoji di keyboard…"
              aria-label="Emoji manual"
              className="h-11"
            />
          ) : null}

          <div className="relative w-2/5">
            <select
              id="note-hours"
              value={hours}
              onChange={(event) => setHours(Number(event.target.value))}
              aria-label="Durasi notes"
              className="h-11 w-full appearance-none rounded-full border bg-background pr-9 pl-4 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <option value={4}>4 jam</option>
              <option value={12}>12 jam</option>
              <option value={24}>1 hari</option>
              <option value={48}>2 hari</option>
            </select>
            <ChevronDown
              className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
          </div>

          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}

          {note ? (
            <Button
              type="button"
              variant="ghost"
              className="h-9 w-full text-xs text-destructive hover:bg-destructive/10"
              onClick={() => void remove()}
              disabled={busy}
            >
              Hapus notes
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
