import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  PictureInPicture2,
  Timer,
  Video,
  VideoOff,
} from 'lucide-react'
import { createRoot, type Root } from 'react-dom/client'
import type { Call } from '@/lib/call'
import { initials } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { User } from '@/types'
import { Button } from '@/components/ui/button'

type Props = {
  call: Call
  peer: User | null
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`
}

const PRESET_MINUTES = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 480, 720, 1440]
const WHEEL_ITEM = 44
const WHEEL_HEIGHT = WHEEL_ITEM * 3

function MinuteWheel({
  value,
  onChange,
}: {
  value: number
  onChange: (minutes: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.scrollTop = Math.max(0, PRESET_MINUTES.indexOf(value)) * WHEEL_ITEM
    // hanya saat mount; scroll berikutnya dikendalikan user
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function handleScroll() {
    const el = ref.current
    if (!el) return
    const index = Math.min(
      PRESET_MINUTES.length - 1,
      Math.max(0, Math.round(el.scrollTop / WHEEL_ITEM)),
    )
    if (PRESET_MINUTES[index] !== value) onChange(PRESET_MINUTES[index])
  }

  return (
    <div className="relative">
      <div className="pointer-events-none absolute inset-x-0 top-1/2 z-10 h-11 -translate-y-1/2 rounded-xl border-y border-white/20 bg-white/5" />
      <div
        ref={ref}
        onScroll={handleScroll}
        className="snap-y snap-mandatory overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{ height: WHEEL_HEIGHT }}
      >
        <div style={{ height: WHEEL_ITEM }} aria-hidden />
        {PRESET_MINUTES.map((minutes) => (
          <button
            key={minutes}
            type="button"
            onClick={() => {
              ref.current?.scrollTo({ top: PRESET_MINUTES.indexOf(minutes) * WHEEL_ITEM })
              onChange(minutes)
            }}
            aria-pressed={minutes === value}
            className={cn(
              'flex w-full snap-center items-center justify-center gap-1 tabular-nums transition-colors',
              minutes === value
                ? 'text-2xl font-semibold text-white'
                : 'text-base text-white/40 hover:text-white/70',
            )}
            style={{ height: WHEEL_ITEM }}
          >
            {minutes}
            <span className="text-sm font-normal text-white/50">menit</span>
          </button>
        ))}
        <div style={{ height: WHEEL_ITEM }} aria-hidden />
      </div>
    </div>
  )
}

function RoundButton({
  label,
  pressed,
  onClick,
  children,
  className,
}: {
  label: string
  pressed?: boolean
  onClick: () => void
  children: ReactNode
  className?: string
}) {
  return (
    <Button
      type="button"
      size="icon"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      className={cn(
        'size-14 rounded-full',
        pressed
          ? 'bg-white text-neutral-950 hover:bg-white/90'
          : 'bg-white/15 text-white hover:bg-white/25 hover:text-white',
        className,
      )}
    >
      {children}
    </Button>
  )
}

type DocumentPip = {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>
}

function getDocumentPip(): DocumentPip | undefined {
  if (typeof window === 'undefined') return undefined
  return (window as typeof window & { documentPictureInPicture?: DocumentPip })
    .documentPictureInPicture
}

function copyStyles(target: Document) {
  document.querySelectorAll('style, link[rel="stylesheet"]').forEach((node) => {
    target.head.appendChild(node.cloneNode(true))
  })
}

function CallPip({
  remoteStream,
  localStream,
  muted,
  cameraOff,
  onToggleMute,
  onToggleCamera,
}: {
  remoteStream: MediaStream | null
  localStream: MediaStream | null
  muted: boolean
  cameraOff: boolean
  onToggleMute: () => void
  onToggleCamera: () => void
}) {
  const remoteRef = useRef<HTMLVideoElement>(null)
  const localRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (remoteRef.current) remoteRef.current.srcObject = remoteStream
  }, [remoteStream])

  useEffect(() => {
    if (localRef.current) localRef.current.srcObject = localStream
  }, [localStream])

  return (
    <div className="flex h-screen w-screen flex-col bg-neutral-950 text-white">
      <div className="relative min-h-0 flex-1 bg-black">
        {/* audio tetap dari video utama; di sini kedua video di-mute agar tidak dobel */}
        <video
          ref={remoteRef}
          autoPlay
          playsInline
          muted
          className="size-full object-cover"
          aria-label="Video lawan bicara"
        />
        <video
          ref={localRef}
          autoPlay
          playsInline
          muted
          className="absolute right-2 bottom-2 h-16 w-12 rounded-md border border-white/20 object-cover"
          aria-label="Video kamu"
        />
      </div>
      <div className="flex shrink-0 items-center justify-center gap-3 bg-neutral-900 px-2 py-2">
        <RoundButton
          label={muted ? 'Nyalakan mikrofon' : 'Matikan mikrofon'}
          pressed={muted}
          onClick={onToggleMute}
          className="size-10"
        >
          {muted ? <MicOff className="size-5" /> : <Mic className="size-5" />}
        </RoundButton>
        <RoundButton
          label={cameraOff ? 'Nyalakan kamera' : 'Matikan kamera'}
          pressed={cameraOff}
          onClick={onToggleCamera}
          className="size-10"
        >
          {cameraOff ? <VideoOff className="size-5" /> : <Video className="size-5" />}
        </RoundButton>
      </div>
    </div>
  )
}

export function CallOverlay({ call, peer }: Props) {
  const localRef = useRef<HTMLVideoElement>(null)
  const remoteRef = useRef<HTMLVideoElement>(null)
  const [now, setNow] = useState(() => Date.now())
  const [timerOpen, setTimerOpen] = useState(false)
  const [minutes, setMinutes] = useState(15)
  const [pipOpen, setPipOpen] = useState(false)
  const pipWinRef = useRef<Window | null>(null)
  const pipRootRef = useRef<Root | null>(null)
  const pipSupported = !!getDocumentPip()
  const name = peer?.display_name ?? 'Kontak'
  const timerLeft = call.timerEndsAt ? Math.max(0, call.timerEndsAt - now) : null
  const graceLeft = call.graceEndsAt ? Math.max(0, call.graceEndsAt - now) : null

  function saveTimer(e: FormEvent) {
    e.preventDefault()
    call.setTimer(minutes)
    setTimerOpen(false)
  }

  async function openPip() {
    const api = getDocumentPip()
    if (!api || pipWinRef.current) return
    try {
      const win = await api.requestWindow({ width: 360, height: 280 })
      pipWinRef.current = win
      copyStyles(win.document)
      win.document.documentElement.className = document.documentElement.className
      win.document.documentElement.style.background = '#0a0a0a'
      win.document.body.style.margin = '0'
      win.document.body.style.background = '#0a0a0a'
      const container = win.document.createElement('div')
      win.document.body.appendChild(container)
      pipRootRef.current = createRoot(container)
      win.addEventListener('pagehide', () => {
        pipRootRef.current?.unmount()
        pipRootRef.current = null
        pipWinRef.current = null
        setPipOpen(false)
      })
      setPipOpen(true)
    } catch {
      // browser menolak request PiP; biarkan panggilan tetap di tab utama
    }
  }

  function closePip() {
    const win = pipWinRef.current
    if (!win) return
    pipWinRef.current = null
    pipRootRef.current?.unmount()
    pipRootRef.current = null
    setPipOpen(false)
    win.close()
  }

  useEffect(() => {
    if (!pipOpen || !pipRootRef.current) return
    pipRootRef.current.render(
      <CallPip
        remoteStream={call.remoteStream}
        localStream={call.localStream}
        muted={call.muted}
        cameraOff={call.cameraOff}
        onToggleMute={call.toggleMute}
        onToggleCamera={call.toggleCamera}
      />,
    )
  }, [pipOpen, call])

  useEffect(() => {
    if (call.phase !== 'active') pipWinRef.current?.close()
  }, [call.phase])

  useEffect(() => {
    return () => {
      pipRootRef.current?.unmount()
      pipRootRef.current = null
      pipWinRef.current?.close()
      pipWinRef.current = null
    }
  }, [])

  useEffect(() => {
    if (localRef.current) localRef.current.srcObject = call.localStream
  }, [call.localStream, call.phase])

  useEffect(() => {
    if (remoteRef.current) remoteRef.current.srcObject = call.remoteStream
  }, [call.remoteStream, call.phase])

  useEffect(() => {
    if (call.phase !== 'active') return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [call.phase])

  if (call.phase === 'idle') return null

  const identity = (
    <div className="flex size-24 items-center justify-center rounded-full bg-white/10 text-2xl font-medium">
      {initials(name)}
    </div>
  )

  if (call.phase === 'active') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Panggilan video dengan ${name}`}
        className="fixed inset-0 z-50 flex flex-col bg-neutral-950 text-white"
      >
        <div className="relative min-h-0 flex-1 bg-black">
          <video
            ref={remoteRef}
            autoPlay
            playsInline
            className="size-full object-cover"
            aria-label={`Video ${name}`}
          />
          {!call.remoteStream ? (
            <p className="absolute inset-0 flex items-center justify-center text-sm text-white/70">
              Menghubungkan video…
            </p>
          ) : null}
          <div className="absolute inset-x-0 top-0 bg-gradient-to-b from-black/70 to-transparent p-3">
            <div className="relative flex min-h-10 items-center justify-center">
              {pipSupported ? (
                <button
                  type="button"
                  onClick={() => {
                    if (pipOpen) closePip()
                    else void openPip()
                  }}
                  aria-label={pipOpen ? 'Tutup mode floating' : 'Buka mode floating'}
                  aria-pressed={pipOpen}
                  className={cn(
                    'absolute top-1/2 left-0 z-10 flex size-9 -translate-y-1/2 items-center justify-center rounded-full transition-colors',
                    pipOpen
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-white/15 text-white hover:bg-white/25',
                  )}
                >
                  <PictureInPicture2 className="size-5" />
                </button>
              ) : null}
              <div className="pt-1 text-center">
                <p className="max-w-[55vw] truncate text-sm font-medium">{name}</p>
                <p className="text-xs tabular-nums text-white/70">
                  {formatDuration(now - (call.startedAt ?? now))}
                </p>
              </div>
              {timerLeft !== null ? (
                <span className="absolute top-1/2 right-0 flex -translate-y-1/2 items-center gap-1 rounded-full bg-white/15 px-2 py-1 text-xs tabular-nums">
                  <Timer className="size-4" />
                  {formatDuration(timerLeft)}
                </span>
              ) : null}
            </div>
          </div>
          <video
            ref={localRef}
            autoPlay
            playsInline
            muted
            className="absolute right-3 bottom-3 h-36 w-28 rounded-xl border border-white/20 object-cover shadow-lg sm:h-44 sm:w-32"
            aria-label="Video kamu"
          />
        </div>
        <div className="flex shrink-0 items-center justify-center gap-4 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <RoundButton
            label={call.muted ? 'Nyalakan mikrofon' : 'Matikan mikrofon'}
            pressed={call.muted}
            onClick={call.toggleMute}
          >
            {call.muted ? <MicOff className="size-6" /> : <Mic className="size-6" />}
          </RoundButton>
          <RoundButton
            label={call.cameraOff ? 'Nyalakan kamera' : 'Matikan kamera'}
            pressed={call.cameraOff}
            onClick={call.toggleCamera}
          >
            {call.cameraOff ? <VideoOff className="size-6" /> : <Video className="size-6" />}
          </RoundButton>
          <RoundButton
            label="Atur akhir panggilan otomatis"
            pressed={timerOpen}
            onClick={() => setTimerOpen((open) => !open)}
            className={
              timerLeft !== null
                ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                : undefined
            }
          >
            <Timer className="size-6" />
          </RoundButton>
          <RoundButton
            label="Akhiri panggilan"
            onClick={call.hangup}
            className="bg-destructive text-white hover:bg-destructive/80"
          >
            <PhoneOff className="size-6" />
          </RoundButton>
        </div>
        {timerOpen && graceLeft === null ? (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="call-timer-title"
            className="absolute inset-0 z-30 flex items-center justify-center bg-black/75 p-6"
          >
            <form
              onSubmit={saveTimer}
              className="w-full max-w-sm space-y-3 rounded-2xl bg-neutral-900 p-5 shadow-xl ring-1 ring-white/10"
            >
              <div className="space-y-1 text-center">
                <p id="call-timer-title" className="text-lg font-semibold">
                  Timer akhir otomatis
                </p>
                <p className="text-sm text-white/70">
                  {timerLeft !== null
                    ? `Aktif, sisa ${formatDuration(timerLeft)}.`
                    : 'Panggilan akan berakhir otomatis setelah waktu habis.'}
                </p>
              </div>
              <MinuteWheel value={minutes} onChange={setMinutes} />
              {timerLeft !== null ? (
                <Button
                  type="button"
                  onClick={() => {
                    call.cancelTimer()
                    setTimerOpen(false)
                  }}
                  className="h-10 w-full rounded-full bg-white/10 text-white hover:bg-white/20"
                >
                  Matikan timer
                </Button>
              ) : null}
              <div className="flex gap-2">
                <Button
                  type="button"
                  onClick={() => setTimerOpen(false)}
                  className="h-10 flex-1 rounded-full bg-white/10 text-white hover:bg-white/20"
                >
                  Batalkan
                </Button>
                <Button
                  type="submit"
                  className="h-10 flex-1 rounded-full bg-white text-neutral-950 hover:bg-white/90"
                >
                  Set
                </Button>
              </div>
            </form>
          </div>
        ) : null}
        {graceLeft !== null ? (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="call-timer-alert"
            className="absolute inset-0 z-30 flex items-center justify-center bg-black/75 p-6"
          >
            <div className="w-full max-w-sm rounded-2xl bg-neutral-900 p-6 text-center shadow-xl ring-1 ring-white/10">
              <p id="call-timer-alert" className="text-lg font-semibold">
                Waktu panggilan habis
              </p>
              <p className="mt-2 text-sm text-white/70">Panggilan akan berakhir otomatis dalam</p>
              <p className="my-3 font-mono text-4xl tabular-nums">
                {Math.max(0, Math.ceil(graceLeft / 1000))}
              </p>
              <p className="text-sm text-white/70">detik</p>
              <Button
                type="button"
                onClick={call.cancelTimer}
                className="mt-4 h-12 w-full rounded-full bg-white text-neutral-950 hover:bg-white/90"
                autoFocus
              >
                Batalkan
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Panggilan video dengan ${name}`}
      className="fixed inset-0 z-50 flex flex-col bg-neutral-950 text-white"
    >
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        {identity}
        <div className="space-y-1">
          <p className="text-xl font-semibold break-words">{name}</p>
          <p className="text-sm text-white/70">
            {call.phase === 'calling'
              ? 'Memanggil…'
              : call.phase === 'ringing'
                ? 'Panggilan video masuk'
                : (call.notice ?? 'Panggilan berakhir.')}
          </p>
        </div>
      </div>

      {call.phase === 'calling' ? (
        <div className="flex shrink-0 justify-center px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button
            type="button"
            onClick={call.hangup}
            className="h-12 rounded-full bg-destructive px-6 text-white hover:bg-destructive/80"
            autoFocus
          >
            Batal
          </Button>
        </div>
      ) : call.phase === 'ringing' ? (
        <div className="flex shrink-0 items-start justify-center gap-10 px-6 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <div className="flex flex-col items-center gap-2">
            <Button
              type="button"
              size="icon"
              onClick={call.reject}
              className="size-16 rounded-full bg-destructive text-white hover:bg-destructive/80"
              aria-label="Tolak panggilan"
              autoFocus
            >
              <PhoneOff className="size-7" />
            </Button>
            <span className="text-xs text-white/70">Tolak</span>
          </div>
          <div className="flex flex-col items-center gap-2">
            <Button
              type="button"
              size="icon"
              onClick={call.accept}
              className="size-16 rounded-full bg-emerald-600 text-white hover:bg-emerald-500"
              aria-label="Terima panggilan"
            >
              <Phone className="size-7" />
            </Button>
            <span className="text-xs text-white/70">Terima</span>
          </div>
        </div>
      ) : (
        <div className="flex shrink-0 justify-center px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button
            type="button"
            onClick={call.dismiss}
            className="h-12 rounded-full bg-white px-6 text-neutral-950 hover:bg-white/90"
            autoFocus
          >
            Tutup
          </Button>
        </div>
      )}
    </div>
  )
}
