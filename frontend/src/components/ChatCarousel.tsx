import { useEffect, useRef } from 'react'
import { assetUrl } from '@/lib/api'
import { initials } from '@/lib/format'
import type { Conversation, User } from '@/types'
import { Avatar, AvatarBadge, AvatarFallback, AvatarImage } from '@/components/ui/avatar'

type Props = {
  conversations: Conversation[]
  onlineIds: Set<string>
  onOpen: (user: User) => void
}

export function ChatCarousel({ conversations, onlineIds, onOpen }: Props) {
  const scrollerRef = useRef<HTMLDivElement>(null)

  // Card di samping mengecil/memudar supaya terlihat berada di belakang.
  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    let frame = 0
    const update = () => {
      const center = el.scrollLeft + el.clientWidth / 2
      const cards = el.querySelectorAll<HTMLElement>('[data-card]')
      for (const card of cards) {
        const cardCenter = card.offsetLeft + card.offsetWidth / 2
        const distance = Math.min(1, Math.abs(center - cardCenter) / (el.clientWidth * 0.8))
        card.style.transform = `scale(${1 - distance * 0.12})`
        card.style.opacity = String(1 - distance * 0.35)
        card.style.zIndex = String(Math.round((1 - distance) * 10))
      }
    }
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(update)
    }
    el.addEventListener('scroll', schedule, { passive: true })
    update()
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('scroll', schedule)
    }
  }, [conversations])

  return (
    <div
      ref={scrollerRef}
      className="flex h-full snap-x snap-mandatory items-center gap-3 overflow-x-auto overflow-y-hidden px-[11vw] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      aria-label="Daftar percakapan carousel"
    >
      {conversations.map((conversation) => {
        const user = conversation.user
        return (
          <button
            key={user.id}
            data-card
            type="button"
            onClick={() => onOpen(user)}
            aria-label={`Buka chat ${user.display_name}`}
            className="flex h-[calc(100%_-_2rem)] max-h-[28rem] min-h-64 w-[72vw] max-w-xs shrink-0 snap-center flex-col items-center justify-center gap-3 rounded-2xl border bg-card p-5 text-center shadow-md transition-[transform,opacity] duration-150 will-change-transform focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <Avatar
              className="size-32"
              style={{ width: '8rem', height: '8rem' }}
            >
              {user.avatar_url ? <AvatarImage src={assetUrl(user.avatar_url)} alt="" /> : null}
              <AvatarFallback className="text-3xl">
                {initials(user.display_name)}
              </AvatarFallback>
              {onlineIds.has(user.id) ? (
                <AvatarBadge
                  className="bg-emerald-500 ring-4"
                  style={{ width: '1rem', height: '1rem' }}
                />
              ) : null}
            </Avatar>
            <p className="w-full truncate text-lg font-semibold">{user.display_name}</p>
            <p className="line-clamp-2 min-h-10 w-full text-sm break-words text-muted-foreground">
              {conversation.note ? (
                <>
                  <span className="mr-1" aria-hidden>
                    {conversation.note.emoji}
                  </span>
                  {conversation.note.body}
                </>
              ) : (
                'Belum ada notes'
              )}
            </p>
          </button>
        )
      })}
    </div>
  )
}
