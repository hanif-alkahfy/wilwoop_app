import { useEffect, useState } from 'react'
import { api, assetUrl, errorMessage } from '@/lib/api'
import { initials } from '@/lib/format'
import type { ContactRequest } from '@/types'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'

type Props = {
  requests: ContactRequest[] | null
  onClose: () => void
  onChanged: () => void
}

export function InvitesSheet({ requests, onClose, onChanged }: Props) {
  const [list, setList] = useState<ContactRequest[] | null>(requests)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (requests) setList(requests)
  }, [requests])

  const respond = async (request: ContactRequest, action: 'accept' | 'reject') => {
    setBusyId(request.id)
    setError(null)
    try {
      await api(`/contacts/requests/${request.id}/${action}`, { method: 'POST' })
      setList((prev) => prev?.filter((r) => r.id !== request.id) ?? prev)
      onChanged()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center md:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Invites"
    >
      <div className="fade-in absolute inset-0 bg-black/60" onClick={onClose} aria-hidden />

      <div className="sheet-up relative flex h-[80dvh] w-full flex-col rounded-t-2xl border-t bg-background shadow-xl md:max-w-md md:rounded-2xl md:border">
        <div className="flex shrink-0 items-center justify-between border-b px-4 py-3">
          <h2 className="text-base font-semibold">Invites</h2>
          <Button type="button" variant="ghost" size="sm" className="h-9" onClick={onClose}>
            Tutup
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {error ? (
            <p role="alert" className="p-4 text-center text-sm text-destructive">
              {error}
            </p>
          ) : null}

          {list === null ? (
            <p role="status" className="p-4 text-center text-sm text-muted-foreground">
              Memuat undangan…
            </p>
          ) : list.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">
              Tidak ada undangan masuk.
            </p>
          ) : (
            <ul>
              {list.map((request) => (
                <li key={request.id} className="flex items-center gap-2 border-b px-4 py-3">
                  <Avatar className="size-9 shrink-0">
                    {request.from.avatar_url ? (
                      <AvatarImage src={assetUrl(request.from.avatar_url)} alt="" />
                    ) : null}
                    <AvatarFallback>{initials(request.from.display_name)}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{request.from.display_name}</p>
                    {request.from.username ? (
                      <p className="truncate text-xs text-muted-foreground">
                        @{request.from.username}
                      </p>
                    ) : null}
                  </div>
                  <Button
                    className="h-10 px-3 text-xs"
                    disabled={busyId === request.id}
                    onClick={() => void respond(request, 'accept')}
                  >
                    Terima
                  </Button>
                  <Button
                    variant="outline"
                    className="h-10 px-3 text-xs"
                    disabled={busyId === request.id}
                    onClick={() => void respond(request, 'reject')}
                  >
                    Tolak
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
