import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from 'lucide-react'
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

export function CallOverlay({ call, peer }: Props) {
  const localRef = useRef<HTMLVideoElement>(null)
  const remoteRef = useRef<HTMLVideoElement>(null)
  const [now, setNow] = useState(() => Date.now())
  const name = peer?.display_name ?? 'Kontak'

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
          <div className="absolute inset-x-0 top-0 flex items-center justify-between gap-2 bg-gradient-to-b from-black/70 to-transparent p-3">
            <p className="truncate text-sm font-medium">{name}</p>
            <p className="shrink-0 font-mono text-sm tabular-nums">
              {formatDuration(now - (call.startedAt ?? now))}
            </p>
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
            label="Akhiri panggilan"
            onClick={call.hangup}
            className="bg-destructive text-white hover:bg-destructive/80"
          >
            <PhoneOff className="size-6" />
          </RoundButton>
        </div>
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
