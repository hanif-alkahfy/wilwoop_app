import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  ChevronRight,
  LogOut,
  MessageCircle,
  Palette,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  User,
  UserPen,
  UserPlus,
} from 'lucide-react'
import { api, assetUrl, errorMessage } from '@/lib/api'
import { useCall } from '@/lib/call'
import { clockTime, initials, relativeTime } from '@/lib/format'
import { socket, useSocketStatus } from '@/lib/socket'
import { getTheme, setTheme, type Theme } from '@/lib/theme'
import { cn } from '@/lib/utils'
import type {
  CallHistoryItem,
  Contact,
  ContactRequest,
  Conversation,
  LastMessage,
  Me,
  User as Peer,
} from '@/types'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Chat } from '@/components/Chat'
import { CallOverlay } from '@/components/CallOverlay'
import { EditProfileSheet } from '@/components/EditProfileSheet'
import { InvitesSheet } from '@/components/InvitesSheet'
import { NewChatSheet } from '@/components/NewChatSheet'

type Tab = 'calls' | 'chats' | 'profile'

type Props = {
  me: Me
  onMeChange: (me: Me) => void
  onLogout: () => Promise<void>
}

const CHAT_PREFIX = '/chat/'
const UUID_PATTERN = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

function peerIDFromPath(): string | null {
  if (!location.pathname.startsWith(CHAT_PREFIX)) return null
  const id = location.pathname.slice(CHAT_PREFIX.length)
  return UUID_PATTERN.test(id) ? id : null
}

export function Home({ me, onMeChange, onLogout }: Props) {
  const [tab, setTab] = useState<Tab>(() => {
    if (peerIDFromPath()) return 'chats'
    const saved = localStorage.getItem('wilwoop:tab')
    return saved === 'calls' || saved === 'profile' ? saved : 'chats'
  })
  const [activePeerId, setActivePeerId] = useState<string | null>(() => peerIDFromPath())
  const [conversations, setConversations] = useState<Conversation[] | null>(null)
  const [conversationsError, setConversationsError] = useState<string | null>(null)
  const [contacts, setContacts] = useState<Contact[] | null>(null)
  const [calls, setCalls] = useState<CallHistoryItem[] | null>(null)
  const [callsError, setCallsError] = useState<string | null>(null)
  const [requests, setRequests] = useState<ContactRequest[] | null>(null)
  const [requestsError, setRequestsError] = useState<string | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [invitesOpen, setInvitesOpen] = useState(false)
  const [notify, setNotify] = useState(
    () =>
      localStorage.getItem('wilwoop:notify') === '1' &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted',
  )
  const [theme, setThemeState] = useState<Theme>(() => getTheme())
  const [notifyNotice, setNotifyNotice] = useState<string | null>(null)
  const [loggingOut, setLoggingOut] = useState(false)
  const [interrupted, setInterrupted] = useState<{ peerId: string } | null>(() => {
    try {
      const raw = sessionStorage.getItem('wilwoop:call-interrupted')
      if (!raw) return null
      sessionStorage.removeItem('wilwoop:call-interrupted')
      const v = JSON.parse(raw) as { peerId?: string; at?: number }
      if (!v.peerId || Date.now() - (v.at ?? 0) > 120_000) return null
      return { peerId: v.peerId }
    } catch {
      return null
    }
  })

  const call = useCall(me.id)
  const status = useSocketStatus()
  const activePeerIdRef = useRef<string | null>(activePeerId)
  const conversationsRef = useRef<Conversation[] | null>(null)
  const notifyRef = useRef(notify)

  const activePeer = useMemo(() => {
    if (!activePeerId) return null
    return (
      contacts?.find((c) => c.id === activePeerId) ??
      conversations?.find((c) => c.user.id === activePeerId)?.user ??
      null
    )
  }, [activePeerId, contacts, conversations])

  useEffect(() => {
    activePeerIdRef.current = activePeerId
  }, [activePeerId])

  useEffect(() => {
    localStorage.setItem('wilwoop:tab', tab)
  }, [tab])

  useEffect(() => {
    const onPop = () => {
      const id = peerIDFromPath()
      setActivePeerId(id)
      if (id) setTab('chats')
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // URL menunjuk chat yang bukan kontak / tidak ada: bersihkan.
  useEffect(() => {
    if (!activePeerId || activePeer) return
    if (contacts === null || conversations === null) return
    setActivePeerId(null)
    history.replaceState({}, '', '/')
  }, [activePeerId, activePeer, contacts, conversations])

  useEffect(() => {
    conversationsRef.current = conversations
  }, [conversations])

  useEffect(() => {
    notifyRef.current = notify
  }, [notify])

  const changeTheme = (next: Theme) => {
    setThemeState(next)
    setTheme(next)
  }

  const toggleNotify = async (on: boolean) => {
    if (!on) {
      setNotify(false)
      setNotifyNotice(null)
      localStorage.setItem('wilwoop:notify', '0')
      return
    }
    if (typeof Notification === 'undefined') {
      setNotifyNotice('Browser ini tidak mendukung notifikasi.')
      return
    }
    try {
      const permission =
        Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission()
      const granted = permission === 'granted'
      setNotify(granted)
      localStorage.setItem('wilwoop:notify', granted ? '1' : '0')
      setNotifyNotice(
        granted ? null : 'Izin notifikasi ditolak. Ubah lewat pengaturan situs di browser.',
      )
    } catch {
      setNotify(false)
      setNotifyNotice('Tidak bisa meminta izin notifikasi.')
    }
  }

  const loadConversations = useCallback(async () => {
    try {
      const data = await api<{ conversations: Conversation[] }>('/conversations')
      setConversations(data.conversations)
      setConversationsError(null)
    } catch (err) {
      setConversationsError(errorMessage(err))
      setConversations((prev) => prev ?? [])
    }
  }, [])

  const loadContacts = useCallback(async () => {
    try {
      const data = await api<{ contacts: Contact[] }>('/contacts')
      setContacts(data.contacts)
    } catch {
      setContacts((prev) => prev ?? [])
    }
  }, [])

  const loadRequests = useCallback(async () => {    try {
      const data = await api<{ requests: ContactRequest[] }>('/contacts/requests')
      setRequests(data.requests)
      setRequestsError(null)
    } catch (err) {
      setRequestsError(errorMessage(err))
      setRequests((prev) => prev ?? [])
    }
  }, [])

  const loadCalls = useCallback(async () => {
    try {
      const data = await api<{ calls: CallHistoryItem[] }>('/calls')
      setCalls(data.calls)
      setCallsError(null)
    } catch (err) {
      setCallsError(errorMessage(err))
      setCalls((prev) => prev ?? [])
    }
  }, [])

  useEffect(() => {
    socket.connect()
  }, [])

  useEffect(() => {
    void loadConversations()
    void loadContacts()
    void loadRequests()
    void loadCalls()
  }, [loadConversations, loadContacts, loadRequests, loadCalls])

  useEffect(() => {
    if (tab === 'calls') void loadCalls()
  }, [tab, loadCalls])

  useEffect(() => {
    if (call.phase === 'idle') void loadCalls()
  }, [call.phase, loadCalls])

  const prevStatus = useRef(status)
  useEffect(() => {
    if (prevStatus.current !== 'open' && status === 'open') {
      void loadConversations()
      void loadContacts()
    }
    prevStatus.current = status
  }, [status, loadConversations, loadContacts])

  useEffect(() => {
    return socket.onFrame((frame) => {
      if (frame.type === 'presence') {
        setContacts((prev) =>
          prev?.map((c) =>
            c.id === frame.payload.user_id ? { ...c, online: frame.payload.online } : c,
          ) ?? prev,
        )
        return
      }

      if (frame.type !== 'chat' || frame.from === me.id) return

      const payload = frame.payload
      const seen = activePeerIdRef.current === frame.from && document.visibilityState === 'visible'

      if (
        notifyRef.current &&
        !seen &&
        document.visibilityState !== 'visible' &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        const sender =
          conversationsRef.current?.find((c) => c.user.id === frame.from)?.user.display_name ??
          'Pesan baru'
        new Notification(sender, { body: payload.body, tag: `wilwoop-${frame.from}` })
      }

      const known = conversationsRef.current?.some((c) => c.user.id === frame.from)
      if (known === false) {
        void loadConversations()
        return
      }

      setConversations((prev) => {
        if (!prev) return prev
        const index = prev.findIndex((c) => c.user.id === frame.from)
        if (index === -1) return prev
        const current = prev[index]
        const updated: Conversation = {
          ...current,
          last_message: {
            id: payload.id,
            sender_id: frame.from,
            body: payload.body,
            created_at: payload.created_at,
          },
          unread: seen ? 0 : current.unread + 1,
        }
        return [updated, ...prev.slice(0, index), ...prev.slice(index + 1)]
      })
    })
  }, [me.id, loadConversations])

  const totalUnread = useMemo(
    () => conversations?.reduce((sum, c) => sum + c.unread, 0) ?? 0,
    [conversations],
  )

  const pendingInvites = requests?.length ?? 0

  useEffect(() => {
    document.title = totalUnread > 0 ? `(${totalUnread}) wilwoop` : 'wilwoop'
    return () => {
      document.title = 'wilwoop'
    }
  }, [totalUnread])

  const onlineIds = useMemo(
    () => new Set((contacts ?? []).filter((c) => c.online).map((c) => c.id)),
    [contacts],
  )

  const callPeer = useMemo(() => {
    if (!call.peerId) return null
    if (activePeer?.id === call.peerId) return activePeer
    return (
      contacts?.find((c) => c.id === call.peerId) ??
      conversations?.find((c) => c.user.id === call.peerId)?.user ??
      null
    )
  }, [activePeer, call.peerId, contacts, conversations])

  const handleRead = useCallback((peerId: string) => {
    setConversations(
      (prev) =>
        prev?.map((c) => (c.user.id === peerId && c.unread !== 0 ? { ...c, unread: 0 } : c)) ??
        prev,
    )
  }, [])

  const handleSent = useCallback((peerId: string, message: LastMessage) => {
    setConversations((prev) => {
      if (!prev) return prev
      const index = prev.findIndex((c) => c.user.id === peerId)
      if (index === -1) return prev
      const updated: Conversation = { ...prev[index], last_message: message, unread: 0 }
      return [updated, ...prev.slice(0, index), ...prev.slice(index + 1)]
    })
  }, [])

  const openConversation = (user: Peer) => {
    setActivePeerId(user.id)
    if (location.pathname !== CHAT_PREFIX + user.id) {
      history.pushState({}, '', CHAT_PREFIX + user.id)
    }
    setConversations(
      (prev) => prev?.map((c) => (c.user.id === user.id ? { ...c, unread: 0 } : c)) ?? prev,
    )
  }

  const closeConversation = () => {
    setActivePeerId(null)
    if (location.pathname !== '/') history.replaceState({}, '', '/')
  }

  const addContactByName = useCallback(
    async (name: string) => {
      const data = await api<{ status: 'pending' | 'accepted' }>('/contacts/request', {
        method: 'POST',
        body: JSON.stringify({ username: name }),
      })
      if (data.status === 'accepted') {
        void loadContacts()
        void loadConversations()
        return `@${name} sekarang menjadi kontakmu.`
      }
      return `Undangan terkirim ke @${name}.`
    },
    [loadContacts, loadConversations],
  )

  const reloadAfterInviteChange = useCallback(() => {
    void loadRequests()
    void loadContacts()
    void loadConversations()
  }, [loadRequests, loadContacts, loadConversations])

  const logout = async () => {
    setLoggingOut(true)
    try {
      await onLogout()
    } finally {
      setLoggingOut(false)
    }
  }

  const onlineDot = (online: boolean) =>
    online ? (
      <span
        className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-background bg-emerald-500"
        aria-hidden
      />
    ) : null

  const renderConversation = (conversation: Conversation) => {
    const online = onlineIds.has(conversation.user.id)
    const last = conversation.last_message
    return (
      <button
        key={conversation.user.id}
        type="button"
        onClick={() => openConversation(conversation.user)}
        className="flex min-h-16 w-full items-center gap-3 border-b px-3 py-2 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none"
      >
        <div className="relative shrink-0">
          <Avatar size="lg">
            {conversation.user.avatar_url ? (
              <AvatarImage src={assetUrl(conversation.user.avatar_url)} alt="" />
            ) : null}
            <AvatarFallback>{initials(conversation.user.display_name)}</AvatarFallback>
          </Avatar>
          {onlineDot(online)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <p className="min-w-0 flex-1 truncate text-sm font-medium">
              {conversation.user.display_name}
            </p>
            {last ? (
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {relativeTime(last.created_at)}
              </span>
            ) : null}
          </div>
          <div className="mt-0.5 flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {last
                ? `${last.sender_id === me.id ? 'Kamu: ' : ''}${last.body}`
                : 'Belum ada pesan'}
            </p>
            {conversation.unread > 0 ? (
              <Badge className="h-4 min-w-4 justify-center px-1 text-[10px]">
                {conversation.unread > 99 ? '99+' : conversation.unread}
              </Badge>
            ) : null}
          </div>
          <span className="sr-only">{online ? 'online' : 'offline'}</span>
        </div>
      </button>
    )
  }

  const navItem = (
    id: Tab,
    label: string,
    icon: typeof Phone,
    badge?: number,
  ) => {
    const Icon = icon
    const active = tab === id
    return (
      <button
        key={id}
        type="button"
        onClick={() => {
          setTab(id)
          if (id !== 'chats') {
            setActivePeerId(null)
            if (location.pathname !== '/') history.replaceState({}, '', '/')
          }
        }}
        aria-current={active ? 'page' : undefined}
        aria-label={label}
        className={cn(
          'flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] transition-colors focus-visible:bg-muted focus-visible:outline-none',
          active ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
        )}
      >
        <span className="relative">
          <Icon className="size-5" aria-hidden />
          {badge && badge > 0 ? (
            <span className="absolute -top-2 left-3 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-medium text-primary-foreground">
              {badge > 99 ? '99+' : badge}
            </span>
          ) : null}
        </span>
        {label}
      </button>
    )
  }

  const errorBox = (text: string, retry: () => void) => (
    <div role="alert" className="flex flex-col items-center gap-3 p-4 text-center">
      <p className="text-sm text-destructive">{text}</p>
      <Button variant="outline" className="h-11" onClick={retry}>
        Coba lagi
      </Button>
    </div>
  )

  const callStatus = (item: CallHistoryItem) => {
    if (item.status === 'missed') {
      return { label: 'Missed', Icon: PhoneMissed, tone: 'text-destructive' }
    }
    if (item.status === 'incoming') {
      return { label: 'Incoming', Icon: PhoneIncoming, tone: 'text-muted-foreground' }
    }
    return { label: 'Outgoing', Icon: PhoneOutgoing, tone: 'text-muted-foreground' }
  }

  const renderCalls = () => (
    <section aria-label="Riwayat panggilan" className="pb-2">
      <p className="px-4 pt-4 pb-1 text-xs font-medium text-muted-foreground">Recent</p>

      {callsError ? (
        errorBox(callsError, () => void loadCalls())
      ) : calls === null ? (
        <p role="status" className="p-4 text-center text-sm text-muted-foreground">
          Memuat panggilan…
        </p>
      ) : calls.length === 0 ? (
        <div className="flex flex-col items-center gap-3 p-6 text-center">
          <Phone className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">Belum ada panggilan</p>
        </div>
      ) : (
        <ul>
          {calls.map((item) => {
            const meta = callStatus(item)
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => call.start(item.user.id)}
                  className="flex min-h-16 w-full items-center gap-3 border-b px-3 py-2 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none"
                >
                  <div className="relative shrink-0">
                    <Avatar size="lg">
                      {item.user.avatar_url ? (
                        <AvatarImage src={assetUrl(item.user.avatar_url)} alt="" />
                      ) : null}
                      <AvatarFallback>{initials(item.user.display_name)}</AvatarFallback>
                    </Avatar>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      className={cn(
                        'truncate text-sm font-medium',
                        item.status === 'missed' && 'text-destructive',
                      )}
                    >
                      {item.user.display_name}
                    </p>
                    <p className={cn('flex items-center gap-1 truncate text-xs', meta.tone)}>
                      <meta.Icon className="size-3 shrink-0" aria-hidden />
                      {meta.label} · {clockTime(item.started_at)}
                    </p>
                  </div>
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted">
                    <Phone className="size-4" aria-hidden />
                  </span>
                  <span className="sr-only">
                    Panggil video {item.user.display_name} lagi
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )

  const renderChats = () => (
    <section aria-label="Daftar percakapan" className="pb-24">
      {conversationsError ? (
        errorBox(conversationsError, () => void loadConversations())
      ) : conversations === null ? (
        <p role="status" className="p-4 text-center text-sm text-muted-foreground">
          Memuat percakapan…
        </p>
      ) : conversations.length === 0 ? (
        <div className="flex flex-col items-center gap-3 p-6 text-center">
          <p className="text-sm text-muted-foreground">
            Belum ada percakapan. Tambahkan kontak dulu.
          </p>
          <Button variant="outline" className="h-11" onClick={() => setSheetOpen(true)}>
            Tambah Kontak
          </Button>
        </div>
      ) : (
        conversations.map(renderConversation)
      )}
    </section>
  )

  const renderProfile = () => (
    <section aria-label="Profile" className="pb-6">
      <div className="flex flex-col items-center gap-1 px-5 pt-[calc(1.5rem+env(safe-area-inset-top))] pb-5 text-center">
        <Avatar size="lg" className="size-20" style={{ width: '5rem', height: '5rem' }}>
          {me.avatar_url ? <AvatarImage src={assetUrl(me.avatar_url)} alt="" /> : null}
          <AvatarFallback className="text-2xl">{initials(me.display_name)}</AvatarFallback>
        </Avatar>
        <p className="mt-2 text-lg font-semibold">{me.display_name}</p>
        <p className="text-sm text-muted-foreground">
          {me.username ? `@${me.username}` : 'wilwoop'}
        </p>
      </div>

      <div className="mx-3 overflow-hidden rounded-xl border bg-card">
        <button
          type="button"
          onClick={() => setEditOpen(true)}
          className="flex min-h-14 w-full items-center gap-3 border-b px-4 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none"
        >
          <UserPen className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 text-sm font-medium">Edit profil</span>
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
        </button>

        <button
          type="button"
          onClick={() => setInvitesOpen(true)}
          className="flex min-h-14 w-full items-center gap-3 border-b px-4 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none"
        >
          <UserPlus className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 text-sm font-medium">Invites</span>
          {pendingInvites > 0 ? (
            <Badge className="h-5 min-w-5 justify-center px-1.5">{pendingInvites}</Badge>
          ) : null}
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
        </button>

        <div className="flex min-h-14 items-center gap-3 border-b px-4">
          <Bell className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <label htmlFor="notify-switch" className="min-w-0 flex-1 text-sm font-medium">
            Notification
          </label>
          <Switch
            id="notify-switch"
            checked={notify}
            onCheckedChange={(checked) => void toggleNotify(checked)}
          />
        </div>
        {notifyNotice ? (
          <p className="px-4 pb-3 text-xs text-destructive">{notifyNotice}</p>
        ) : null}

        <div className="px-4 py-3">
          <div className="flex items-center gap-3">
            <Palette className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 text-sm font-medium">Appearance</span>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
            {(
              [
                ['system', 'System'],
                ['light', 'Light'],
                ['dark', 'Dark'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => changeTheme(value)}
                aria-pressed={theme === value}
                className={cn(
                  'min-h-9 rounded-md text-xs font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
                  theme === value
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {requestsError ? (
        <p role="alert" className="px-4 pt-3 text-xs text-destructive">
          {requestsError}
        </p>
      ) : null}

      <div className="px-3 pt-4">
        <Button
          variant="outline"
          className="h-11 w-full"
          onClick={() => void logout()}
          disabled={loggingOut}
        >
          <LogOut />
          {loggingOut ? 'Keluar…' : 'Keluar'}
        </Button>
      </div>
    </section>
  )

  return (
    <div className="flex h-full flex-col bg-background text-foreground">
      <div className="flex min-h-0 flex-1 md:grid md:grid-cols-[20rem_minmax(0,1fr)]">
        <aside
          className={cn(
            'relative flex min-h-0 w-full flex-col border-border md:border-r',
            activePeer ? 'hidden md:flex' : 'flex',
          )}
        >
          {tab !== 'profile' ? (
            <header className="relative shrink-0 px-4 pt-[calc(1.5rem+env(safe-area-inset-top))] pb-3">
              <h1 className="text-2xl font-bold tracking-tight">
                {tab === 'calls' ? 'Calls' : 'Chats'}
              </h1>
              {tab === 'chats' ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute top-[calc(1.5rem+env(safe-area-inset-top))] right-4 size-10"
                  onClick={() => setSheetOpen(true)}
                  aria-label="Tambah kontak"
                >
                  <UserPlus className="size-5" aria-hidden />
                </Button>
              ) : null}
            </header>
          ) : null}

          {interrupted ? (
            <div className="flex shrink-0 items-center gap-2 border-b bg-muted/60 px-3 py-2">
              <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                Panggilan terputus karena halaman dimuat ulang.
              </p>
              <Button
                size="sm"
                className="h-8 shrink-0"
                onClick={() => {
                  call.start(interrupted.peerId)
                  setInterrupted(null)
                }}
              >
                Panggil ulang
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="size-8 shrink-0 p-0"
                onClick={() => setInterrupted(null)}
                aria-label="Tutup"
              >
                ×
              </Button>
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {tab === 'calls' ? renderCalls() : tab === 'chats' ? renderChats() : renderProfile()}
          </div>

          <nav
            aria-label="Navigasi utama"
            className="flex shrink-0 items-stretch border-t pb-[env(safe-area-inset-bottom)]"
          >
            {navItem('calls', 'Calls', Phone)}
            {navItem('chats', 'Chats', MessageCircle, totalUnread)}
            {navItem('profile', 'Profile', User, pendingInvites)}
          </nav>
        </aside>

        <section className={cn('min-h-0 flex-1', activePeer ? 'flex' : 'hidden md:flex')}>
          {activePeer ? (
            <Chat
              key={activePeer.id}
              me={me}
              peer={activePeer}
              online={onlineIds.has(activePeer.id)}
              onBack={closeConversation}
              onRead={handleRead}
              onSent={handleSent}
              onCall={() => call.start(activePeer.id)}
            />
          ) : (
            <div className="hidden h-full w-full flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground md:flex">
              <MessageCircle className="size-8" aria-hidden />
              <p className="text-sm">Pilih percakapan untuk mulai chat.</p>
            </div>
          )}
        </section>
      </div>
      <NewChatSheet
        open={sheetOpen}
        contacts={contacts}
        onClose={() => setSheetOpen(false)}
        onPick={(contact) => {
          setSheetOpen(false)
          openConversation(contact)
          setTab('chats')
        }}
        onAdd={addContactByName}
      />
      {editOpen ? (
        <EditProfileSheet
          me={me}
          onClose={() => setEditOpen(false)}
          onMeChange={onMeChange}
          onSaved={(updated) => {
            onMeChange(updated)
            void loadConversations()
          }}
        />
      ) : null}
      {invitesOpen ? (
        <InvitesSheet
          requests={requests}
          onClose={() => setInvitesOpen(false)}
          onChanged={reloadAfterInviteChange}
        />
      ) : null}
      <CallOverlay call={call} peer={callPeer} />
    </div>
  )
}
