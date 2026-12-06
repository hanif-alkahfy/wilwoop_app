import { useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { api, assetUrl, errorMessage } from '@/lib/api'
import { initials } from '@/lib/format'
import { socket } from '@/lib/socket'
import type { ProfileDetail } from '@/types'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'

type Props = {
  peerId: string
  onBack: () => void
}

export function FriendProfile({ peerId, onBack }: Props) {
  const [data, setData] = useState<ProfileDetail | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setData(null)
    setError(null)
    api<ProfileDetail>(`/profiles/${encodeURIComponent(peerId)}`)
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err))
      })
    return () => {
      cancelled = true
    }
  }, [peerId])

  useEffect(() => {
    return socket.onFrame((frame) => {
      if (frame.type !== 'note' || frame.from !== peerId) return
      setData((prev) => (prev ? { ...prev, note: frame.payload.note } : prev))
    })
  }, [peerId])

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-background">
      <header className="flex shrink-0 items-center gap-2 border-b px-2 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11"
          onClick={onBack}
          aria-label="Kembali"
        >
          <ArrowLeft />
        </Button>
        <p className="text-sm font-medium">Profil</p>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto pb-6">
        {error ? (
          <p role="alert" className="p-6 text-center text-sm text-destructive">
            {error}
          </p>
        ) : !data ? (
          <p role="status" className="p-6 text-center text-sm text-muted-foreground">
            Memuat profil…
          </p>
        ) : (
          <>
            <div className="flex flex-col items-center gap-1 px-5 py-6 text-center">
              <Avatar className="size-24">
                {data.user.avatar_url ? (
                  <AvatarImage src={assetUrl(data.user.avatar_url)} alt="" />
                ) : null}
                <AvatarFallback className="text-2xl">
                  {initials(data.user.display_name)}
                </AvatarFallback>
              </Avatar>
              <p className="mt-2 text-lg font-semibold">{data.user.display_name}</p>
              <p className="text-sm text-muted-foreground">
                {data.user.username ? `@${data.user.username}` : '—'}
              </p>
            </div>

            <div className="mx-3 space-y-3">
              <section aria-label="Notes" className="rounded-xl border bg-card p-5 text-center">
                <p className="text-xs font-medium text-muted-foreground">Notes</p>
                {data.note ? (
                  <>
                    <p className="mt-3 text-5xl leading-none" aria-hidden>
                      {data.note.emoji}
                    </p>
                    <p className="mt-3 text-sm break-words whitespace-pre-wrap">
                      {data.note.body}
                    </p>
                  </>
                ) : (
                  <p className="mt-3 text-sm text-muted-foreground">Belum ada notes</p>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
