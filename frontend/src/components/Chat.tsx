import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUp, Check, CheckCheck, CircleAlert, Clock, Video } from 'lucide-react'
import { api, assetUrl, errorMessage } from '@/lib/api'
import { clockTime, dayLabel, initials } from '@/lib/format'
import { socket, useSocketStatus } from '@/lib/socket'
import type { LastMessage, Me, Message as ApiMessage, ProfileDetail, User } from '@/types'
import { Avatar, AvatarBadge, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button } from '@/components/ui/button'
import { Message, MessageContent } from '@/components/ui/message'
import { NoteBubble } from '@/components/NoteBubble'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller'
import { Textarea } from '@/components/ui/textarea'

type ChatMessage = {
  key: string
  id: number | null
  clientMsgId?: string
  senderId: string
  body: string
  createdAt: string
  deliveredAt: string | null
  readAt: string | null
  failed?: boolean
}

type Props = {
  me: Me
  peer: User
  online: boolean
  onBack: () => void
  onRead: (peerId: string) => void
  onSent: (peerId: string, message: LastMessage) => void
  onCall: () => void
  onProfile: () => void
}

const PAGE_SIZE = 50
const SEND_TIMEOUT = 10_000

function fromServer(m: ApiMessage): ChatMessage {
  return {
    key: `m-${m.id}`,
    id: m.id,
    senderId: m.sender_id,
    body: m.body,
    createdAt: m.created_at,
    deliveredAt: m.delivered_at,
    readAt: m.read_at,
  }
}

function mergeLatest(prev: ChatMessage[] | null, fetched: ApiMessage[]): ChatMessage[] | null {
  if (!prev) return fetched.slice().reverse().map(fromServer)
  const byId = new Map<number, ChatMessage>()
  for (const m of prev) {
    if (m.id !== null) byId.set(m.id, m)
  }
  for (const m of fetched) byId.set(m.id, fromServer(m))
  const pending = prev.filter((m) => m.id === null)
  const ordered = [...byId.values()].sort((a, b) => (a.id ?? 0) - (b.id ?? 0))
  return [...ordered, ...pending]
}

export function Chat({ me, peer, online, onBack, onRead, onSent, onCall, onProfile }: Props) {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [olderError, setOlderError] = useState<string | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [text, setText] = useState('')
  const [socketError, setSocketError] = useState<string | null>(null)
  const [peerDeliveredUpTo, setPeerDeliveredUpTo] = useState(0)
  const [peerReadUpTo, setPeerReadUpTo] = useState(0)
  const [peerNote, setPeerNote] = useState<ProfileDetail['note']>(null)

  const status = useSocketStatus()
  const textRef = useRef<HTMLTextAreaElement>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  const loadedRef = useRef(false)
  const lastReadSent = useRef(0)
  const timers = useRef(new Map<string, number>())
  const pendingIds = useRef(new Set<string>())

  // iOS tidak mengecilkan layout saat keyboard muncul; angkat composer setinggi keyboard.
  useEffect(() => {
    const vv = window.visualViewport
    const el = shellRef.current
    if (!vv || !el) return
    let frame = 0
    const update = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
        // Abaikan perubahan kecil dari toolbar browser; keyboard selalu > 80px.
        el.style.paddingBottom = inset > 80 ? `${inset}px` : ''
      })
    }
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    update()
    return () => {
      cancelAnimationFrame(frame)
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    loadedRef.current = false
    lastReadSent.current = 0
    setMessages(null)
    setLoadError(null)
    setOlderError(null)
    setHasMore(false)
    setPeerDeliveredUpTo(0)
    setPeerReadUpTo(0)

    const run = async () => {
      try {
        const data = await api<{ messages: ApiMessage[] }>(
          `/messages?with=${encodeURIComponent(peer.id)}&limit=${PAGE_SIZE}`,
          { signal: controller.signal },
        )
        if (cancelled) return
        setMessages(data.messages.slice().reverse().map(fromServer))
        setHasMore(data.messages.length === PAGE_SIZE)
        loadedRef.current = true
      } catch (err) {
        if (cancelled) return
        setLoadError(errorMessage(err))
        setMessages([])
      }
    }
    void run()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [peer.id, reloadKey])

  // Notes teman untuk bubble di header; diperbarui saat chat dibuka lagi.
  useEffect(() => {
    let cancelled = false
    setPeerNote(null)
    api<ProfileDetail>(`/profiles/${encodeURIComponent(peer.id)}`)
      .then((res) => {
        if (!cancelled) setPeerNote(res.note)
      })
      .catch(() => {
        if (!cancelled) setPeerNote(null)
      })
    return () => {
      cancelled = true
    }
  }, [peer.id])

  useEffect(() => {
    const off = socket.onFrame((frame) => {
      if (frame.type === 'note') {
        if (frame.from === peer.id) setPeerNote(frame.payload.note)
        return
      }

      if (frame.type === 'delivered') {
        if (frame.from === peer.id) {
          setPeerDeliveredUpTo((prev) => Math.max(prev, frame.payload.up_to_id))
        }
        return
      }

      if (frame.type === 'read') {
        if (frame.from === peer.id) {
          setPeerReadUpTo((prev) => Math.max(prev, frame.payload.up_to_id))
        }
        return
      }

      if (frame.type === 'error') {
        setSocketError(frame.payload.message)
        setMessages((prev) =>
          prev?.map((m) => (m.id === null && !m.failed ? { ...m, failed: true } : m)) ?? prev,
        )
        return
      }

      if (frame.type !== 'chat') return
      const p = frame.payload
      if (frame.from === me.id && p.client_msg_id && pendingIds.current.has(p.client_msg_id)) {
        pendingIds.current.delete(p.client_msg_id)
        onSent(peer.id, {
          id: p.id,
          sender_id: me.id,
          body: p.body,
          created_at: p.created_at,
        })
      }
      setMessages((prev) => {
        if (!prev) return prev
        if (prev.some((m) => m.id === p.id)) return prev
        if (p.client_msg_id) {
          const index = prev.findIndex((m) => m.clientMsgId === p.client_msg_id)
          if (index >= 0) {
            const next = [...prev]
            next[index] = {
              ...next[index],
              id: p.id,
              body: p.body,
              createdAt: p.created_at,
              failed: false,
            }
            return next
          }
        }
        if (frame.from !== peer.id && frame.from !== me.id) return prev
        return [
          ...prev,
          {
            key: `m-${p.id}`,
            id: p.id,
            senderId: frame.from,
            body: p.body,
            createdAt: p.created_at,
            deliveredAt: null,
            readAt: null,
          },
        ]
      })
    })
    return off
  }, [peer.id, me.id, onSent])

  useEffect(() => {
    if (status !== 'open') {
      setMessages((prev) =>
        prev?.map((m) => (m.id === null && !m.failed ? { ...m, failed: true } : m)) ?? prev,
      )
      return
    }
    if (!loadedRef.current) return

    let cancelled = false
    const run = async () => {
      try {
        const data = await api<{ messages: ApiMessage[] }>(
          `/messages?with=${encodeURIComponent(peer.id)}&limit=${PAGE_SIZE}`,
        )
        if (cancelled) return
        setMessages((prev) => mergeLatest(prev, data.messages))
      } catch {
        // reconnect berikutnya akan mencoba lagi
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [status, peer.id])

  useEffect(() => {
    const el = textRef.current
    if (!el) return
    el.style.height = 'auto'
    // scrollHeight tidak menghitung border 1px atas+bawah; tanpa +2 isinya meluber 2px dan scrollbar muncul.
    el.style.height = `${Math.min(el.scrollHeight + 2, 160)}px`
  }, [text])

  useEffect(() => {
    const map = timers.current
    return () => {
      for (const timer of map.values()) window.clearTimeout(timer)
      map.clear()
    }
  }, [])

  const sendRead = useCallback(() => {
    if (status !== 'open' || document.visibilityState !== 'visible') return
    const last = messages?.reduce(
      (max, m) => (m.id !== null && m.senderId === peer.id ? Math.max(max, m.id) : max),
      0,
    )
    if (!last || last <= lastReadSent.current) return
    if (socket.send({ type: 'read', to: peer.id, payload: { up_to_id: last } })) {
      lastReadSent.current = last
      onRead(peer.id)
    }
  }, [messages, peer.id, onRead, status])

  useEffect(() => {
    sendRead()
  }, [sendRead])

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') sendRead()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [sendRead])

  const send = () => {
    const body = text.trim()
    if (!body || status !== 'open') return

    // crypto.randomUUID hanya ada di secure context; LAN http di HP tidak punya.
    const clientMsgId = `tmp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    setMessages((prev) => [
      ...(prev ?? []),
      {
        key: clientMsgId,
        id: null,
        clientMsgId,
        senderId: me.id,
        body,
        createdAt: new Date().toISOString(),
        deliveredAt: null,
        readAt: null,
      },
    ])
    setText('')
    setSocketError(null)

    pendingIds.current.add(clientMsgId)
    const sent = socket.send({
      type: 'chat',
      to: peer.id,
      payload: { client_msg_id: clientMsgId, body },
    })
    if (!sent) {
      pendingIds.current.delete(clientMsgId)
      setMessages((prev) =>
        prev?.map((m) => (m.clientMsgId === clientMsgId ? { ...m, failed: true } : m)) ?? prev,
      )
      return
    }

    const timer = window.setTimeout(() => {
      timers.current.delete(clientMsgId)
      pendingIds.current.delete(clientMsgId)
      setMessages((prev) =>
        prev?.map((m) =>
          m.clientMsgId === clientMsgId && m.id === null ? { ...m, failed: true } : m,
        ) ?? prev,
      )
    }, SEND_TIMEOUT)
    timers.current.set(clientMsgId, timer)
  }

  const loadOlder = async () => {
    if (loadingOlder || !hasMore || !messages) return
    const oldest = messages.reduce<number | null>(
      (min, m) => (m.id !== null && (min === null || m.id < min) ? m.id : min),
      null,
    )
    if (oldest === null) return

    setLoadingOlder(true)
    setOlderError(null)
    try {
      const data = await api<{ messages: ApiMessage[] }>(
        `/messages?with=${encodeURIComponent(peer.id)}&before_id=${oldest}&limit=${PAGE_SIZE}`,
      )
      const older = data.messages.slice().reverse().map(fromServer)
      setMessages((prev) => {
        if (!prev) return older
        const known = new Set(prev.map((m) => m.id).filter((id): id is number => id !== null))
        return [...older.filter((m) => m.id !== null && !known.has(m.id)), ...prev]
      })
      setHasMore(data.messages.length === PAGE_SIZE)
    } catch (err) {
      setOlderError(errorMessage(err))
    } finally {
      setLoadingOlder(false)
    }
  }

  const isDelivered = (m: ChatMessage) =>
    m.id !== null && (m.deliveredAt !== null || m.id <= peerDeliveredUpTo)

  const isRead = (m: ChatMessage) =>
    m.id !== null && (m.readAt !== null || m.id <= peerReadUpTo)

  const delivery = (m: ChatMessage) => {
    if (m.failed) {
      return { label: 'gagal terkirim', Icon: CircleAlert, className: 'size-3 text-destructive' }
    }
    if (m.id === null) {
      return { label: 'mengirim', Icon: Clock, className: 'size-3' }
    }
    if (isRead(m)) {
      return { label: 'dibaca', Icon: CheckCheck, className: 'size-3.5 text-blue-700' }
    }
    if (isDelivered(m)) {
      return { label: 'diterima', Icon: CheckCheck, className: 'size-3.5' }
    }
    return { label: 'terkirim', Icon: Check, className: 'size-3.5' }
  }

  const activeNote =
    peerNote && new Date(peerNote.expires_at).getTime() > Date.now() ? peerNote : null

  return (
    <div ref={shellRef} className="flex h-full min-h-0 w-full flex-col bg-background">
      <header className="relative flex shrink-0 items-center gap-2 border-b px-2 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 md:hidden"
          onClick={onBack}
          aria-label="Kembali ke daftar percakapan"
        >
          <ArrowLeft />
        </Button>
        <button
          type="button"
          onClick={onProfile}
          aria-label={`Buka profil ${peer.display_name}`}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Avatar size="lg" className="size-9">
            {peer.avatar_url ? <AvatarImage src={assetUrl(peer.avatar_url)} alt="" /> : null}
            <AvatarFallback>{initials(peer.display_name)}</AvatarFallback>
            {online ? <AvatarBadge className="bg-emerald-500" /> : null}
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{peer.display_name}</p>
            <span className="sr-only">{online ? 'online' : 'offline'}</span>
          </div>
        </button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-12 shrink-0"
          onClick={onCall}
          aria-label={`Panggil video ${peer.display_name}`}
        >
          <Video className="size-6" />
        </Button>
        {activeNote ? (
          <NoteBubble
            name={peer.display_name}
            note={activeNote}
            className="left-[6.25rem] top-[calc(3rem+env(safe-area-inset-top))]"
          />
        ) : null}
      </header>


      <MessageScrollerProvider autoScroll defaultScrollPosition="end">
        <MessageScroller className="min-h-0 flex-1">
          <MessageScrollerViewport
            preserveScrollOnPrepend
            aria-label={`Riwayat pesan dengan ${peer.display_name}`}
            className="px-3 py-4"
          >
            {messages === null ? (
              <p role="status" className="py-8 text-center text-sm text-muted-foreground">
                Memuat pesan…
              </p>
            ) : loadError ? (
              <div role="alert" className="flex flex-col items-center gap-3 py-8 text-center">
                <p className="text-sm text-destructive">{loadError}</p>
                <Button
                  variant="outline"
                  className="h-11"
                  onClick={() => setReloadKey((n) => n + 1)}
                >
                  Coba lagi
                </Button>
              </div>
            ) : messages.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Belum ada pesan. Sapa {peer.display_name} dulu.
              </p>
            ) : (
              <MessageScrollerContent className="gap-3">
                {hasMore || olderError ? (
                  <div className="flex flex-col items-center gap-1 pb-2">
                    {hasMore ? (
                      <Button
                        variant="outline"
                        className="h-11"
                        onClick={() => void loadOlder()}
                        disabled={loadingOlder}
                      >
                        {loadingOlder ? 'Memuat…' : 'Muat pesan lama'}
                      </Button>
                    ) : null}
                    {olderError ? (
                      <p role="alert" className="text-xs text-destructive">
                        {olderError}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {messages.map((m, i) => {
                  const mine = m.senderId === me.id
                  const meta = mine ? delivery(m) : null
                  const prev = messages[i - 1]
                  const newDay =
                    !prev ||
                    new Date(prev.createdAt).toDateString() !==
                      new Date(m.createdAt).toDateString()
                  return (
                    <Fragment key={m.key}>
                      {newDay ? (
                        <div role="separator" className="flex justify-center py-1">
                          <span className="rounded-full bg-muted px-3 py-1 text-[11px] font-medium text-muted-foreground">
                            {dayLabel(m.createdAt)}
                          </span>
                        </div>
                      ) : null}
                      <MessageScrollerItem messageId={String(m.id ?? m.key)}>
                        <Message align={mine ? 'end' : 'start'}>
                          <MessageContent>
                            <Bubble
                              align={mine ? 'end' : 'start'}
                              variant={m.failed ? 'destructive' : mine ? 'default' : 'muted'}
                            >
                              <BubbleContent className="flex items-end gap-2">
                                <span className="min-w-0 whitespace-pre-wrap break-words">{m.body}</span>
                                <span className="flex shrink-0 items-center gap-1 pb-0.5 text-[10px] leading-none">
                                  <span className="opacity-70">{clockTime(m.createdAt)}</span>
                                  {meta ? (
                                    <span className="flex items-center">
                                      <meta.Icon className={meta.className} aria-hidden />
                                      <span className="sr-only">{meta.label}</span>
                                    </span>
                                  ) : null}
                                </span>
                              </BubbleContent>
                            </Bubble>
                          </MessageContent>
                        </Message>
                      </MessageScrollerItem>
                    </Fragment>
                  )
                })}
              </MessageScrollerContent>
            )}
          </MessageScrollerViewport>
          <MessageScrollerButton />
        </MessageScroller>
      </MessageScrollerProvider>

      <div className="shrink-0 border-t p-2">
        {status !== 'open' ? (
          <p role="status" className="px-2 pb-2 text-xs text-muted-foreground">
            Menyambung ulang…
          </p>
        ) : null}
        {socketError ? (
          <p role="alert" className="px-2 pb-2 text-xs text-destructive">
            {socketError}
          </p>
        ) : null}
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            send()
          }}
        >
          <label htmlFor="chat-input" className="sr-only">
            Pesan untuk {peer.display_name}
          </label>
          <Textarea
            id="chat-input"
            ref={textRef}
            rows={1}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                send()
              }
            }}
            onFocus={(event) => {
              // iOS: bar Done/panah tidak punya API resmi untuk dimatikan.
              // Trik inputmode ini eksperimental; hapus blok ini kalau keyboard bermasalah.
              const el = event.currentTarget
              if (!/iPhone|iPad|iPod/.test(navigator.userAgent)) return
              el.setAttribute('inputmode', 'none')
              window.setTimeout(() => el.setAttribute('inputmode', 'text'), 100)
            }}
            placeholder={
              status === 'open' ? 'Tulis pesan…' : 'Menyambung ulang…'
            }
            maxLength={4000}
            className="max-h-40 min-h-10 min-w-0 resize-none overflow-y-auto rounded-3xl px-4 py-2 focus-visible:border-input focus-visible:ring-0"
          />
          <Button
            type="submit"
            size="icon"
            className="size-11 shrink-0 rounded-full"
            disabled={status !== 'open' || text.trim() === ''}
            aria-label="Kirim pesan"
          >
            <ArrowUp className="size-5" />
          </Button>
        </form>
      </div>
    </div>
  )
}
