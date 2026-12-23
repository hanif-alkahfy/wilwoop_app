import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  PictureInPicture2,
  Timer,
  Video,
  VideoOff,
  X,
} from 'lucide-react'
import { createRoot, type Root } from 'react-dom/client'
import { assetUrl } from '@/lib/api'
import type { Call } from '@/lib/call'
import { initials } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { User } from '@/types'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'

type Props = {
  call: Call
  peer: User | null
  me: User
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

type PreviewCorner = 'tl' | 'tr' | 'bl' | 'br'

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

type PipVideo = HTMLVideoElement & {
  webkitSupportsPresentationMode?: (mode: string) => boolean
  webkitSetPresentationMode?: (mode: string) => void
  webkitPresentationMode?: string
}

function supportsVideoPip(video: HTMLVideoElement | null): boolean {
  if (!video) return false
  const v = video as PipVideo
  // iOS Safari di PWA Home Screen melaporkan true padahal PiP tidak jalan; probe webkit yang akurat.
  if (
    typeof v.webkitSupportsPresentationMode === 'function' &&
    !v.webkitSupportsPresentationMode('picture-in-picture')
  ) {
    return false
  }
  if (
    typeof v.requestPictureInPicture === 'function' &&
    document.pictureInPictureEnabled &&
    !v.disablePictureInPicture
  ) {
    return true
  }
  return typeof v.webkitSetPresentationMode === 'function'
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  const vw = video.videoWidth
  const vh = video.videoHeight
  if (!vw || !vh) return
  const scale = Math.max(w / vw, h / vh)
  const sw = w / scale
  const sh = h / scale
  ctx.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, x, y, w, h)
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

export function CallOverlay({ call, peer, me }: Props) {
  const localRef = useRef<HTMLVideoElement>(null)
  const remoteRef = useRef<HTMLVideoElement>(null)
  const [now, setNow] = useState(() => Date.now())
  const [timerOpen, setTimerOpen] = useState(false)
  const [minutes, setMinutes] = useState(15)
  const [pipOpen, setPipOpen] = useState(false)
  const [videoPipSupported, setVideoPipSupported] = useState(false)
  const [videoPipActive, setVideoPipActive] = useState(false)
  const [controlsVisible, setControlsVisible] = useState(true)
  const [interactAt, setInteractAt] = useState(0)
  const pipWinRef = useRef<Window | null>(null)
  const pipRootRef = useRef<Root | null>(null)
  const pipSupported = !!getDocumentPip()
  const name = peer?.display_name ?? 'Kontak'
  const timerLeft = call.timerEndsAt ? Math.max(0, call.timerEndsAt - now) : null
  const graceLeft = call.graceEndsAt ? Math.max(0, call.graceEndsAt - now) : null
  const showSelfPreview =
    (call.phase === 'ringing' || call.phase === 'calling') && !!call.localStream
  const [localBig, setLocalBig] = useState(false)
  const localBigRef = useRef(localBig)
  localBigRef.current = localBig
  const videoPipRef = useRef<{
    stop: (exit?: boolean, notify?: boolean) => void
  } | null>(null)
  const bigUser = localBig ? me : peer
  const bigCameraOff = localBig ? call.cameraOff : call.peerCameraOff
  const smallUser = localBig ? peer : me
  const smallCameraOff = localBig ? call.peerCameraOff : call.cameraOff
  const [previewCorner, setPreviewCorner] = useState<PreviewCorner>('br')
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null)
  const previewBoxRef = useRef<HTMLDivElement>(null)
  const previewDragRef = useRef<{
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
  } | null>(null)

  function onPreviewPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    const box = previewBoxRef.current
    const parent = box?.parentElement
    if (!box || !parent) return
    const boxRect = box.getBoundingClientRect()
    const parentRect = parent.getBoundingClientRect()
    previewDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originX: boxRect.left - parentRect.left,
      originY: boxRect.top - parentRect.top,
      moved: false,
    }
    setDragPos({ x: boxRect.left - parentRect.left, y: boxRect.top - parentRect.top })
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function onPreviewPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = previewDragRef.current
    const box = previewBoxRef.current
    const parent = box?.parentElement
    if (!drag || !box || !parent) return
    const dx = e.clientX - drag.startX
    const dy = e.clientY - drag.startY
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) drag.moved = true
    const margin = 12
    const maxX = Math.max(margin, parent.clientWidth - box.offsetWidth - margin)
    const maxY = Math.max(margin, parent.clientHeight - box.offsetHeight - margin)
    setDragPos({
      x: Math.min(Math.max(margin, drag.originX + dx), maxX),
      y: Math.min(Math.max(margin, drag.originY + dy), maxY),
    })
  }

  function onPreviewPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = previewDragRef.current
    previewDragRef.current = null
    setDragPos(null)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (!drag) return
    if (!drag.moved) {
      setLocalBig((big) => !big)
      return
    }
    const box = previewBoxRef.current
    const parent = box?.parentElement
    if (!box || !parent) return
    const boxRect = box.getBoundingClientRect()
    const parentRect = parent.getBoundingClientRect()
    const midX = parentRect.left + parentRect.width / 2
    const midY = parentRect.top + parentRect.height / 2
    const centerX = boxRect.left + boxRect.width / 2
    const centerY = boxRect.top + boxRect.height / 2
    setPreviewCorner(
      `${centerY < midY ? 't' : 'b'}${centerX < midX ? 'l' : 'r'}` as PreviewCorner,
    )
  }

  function onPreviewPointerCancel() {
    previewDragRef.current = null
    setDragPos(null)
  }

  const wakeControls = useCallback(() => {
    setControlsVisible(true)
    setInteractAt(Date.now())
  }, [])

  useEffect(() => {
    if (call.phase !== 'active' || !controlsVisible) return
    // jangan sembunyikan saat modal timer / popup konfirmasi terbuka
    if (timerOpen || graceLeft !== null) return
    const timer = window.setTimeout(() => setControlsVisible(false), 5000)
    return () => window.clearTimeout(timer)
  }, [call.phase, controlsVisible, timerOpen, graceLeft, interactAt])

  useEffect(() => {
    if (call.phase !== 'active') {
      setControlsVisible(true)
      setLocalBig(false)
    }
  }, [call.phase])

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

  // PiP HP: komposit video lawan + kamera sendiri lewat canvas, karena PiP hanya satu <video>.
  function enterVideoPip() {
    if (videoPipRef.current || call.phase !== 'active' || !call.remoteStream) return
    const remoteStream = call.remoteStream
    const localStream = call.localStream
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const makeSource = (stream: MediaStream | null) => {
      const v = document.createElement('video')
      v.muted = true
      v.autoplay = true
      v.playsInline = true
      v.setAttribute('playsinline', '')
      v.srcObject = stream
      v.style.cssText =
        'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none'
      document.body.appendChild(v)
      if (stream) void v.play().catch(() => {})
      return v
    }
    const remoteSrc = makeSource(remoteStream)
    const localSrc = makeSource(localStream)

    const draw = () => {
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      drawCover(ctx, remoteSrc, 0, 0, canvas.width, canvas.height)
      if (!localStream) return
      const w = 176
      const h = 132
      const m = 12
      const x = canvas.width - w - m
      const y = canvas.height - h - m
      drawCover(ctx, localSrc, x, y, w, h)
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'
      ctx.lineWidth = 2
      ctx.strokeRect(x, y, w, h)
    }
    // Safari butuh canvas sudah berisi frame sebelum captureStream.
    draw()
    draw()
    draw()

    let canvasStream: MediaStream
    try {
      canvasStream = canvas.captureStream(20)
    } catch {
      remoteSrc.remove()
      localSrc.remove()
      return
    }

    // Video kanvas (2 kamera) + audio lawan bicara supaya suara tetap jalan saat aplikasi lain dibuka.
    const pipStream = new MediaStream([
      ...canvasStream.getVideoTracks(),
      ...remoteStream.getAudioTracks(),
    ])
    const video = document.createElement('video') as PipVideo
    const session: { stop: (exit?: boolean, notify?: boolean) => void } = {
      stop: () => {},
    }
    video.muted = false
    video.defaultMuted = false
    video.volume = 1
    video.autoplay = true
    video.playsInline = true
    video.setAttribute('playsinline', '')
    video.setAttribute('autoplay', '')
    video.srcObject = pipStream
    // Tetap kecil dan terlihat (bukan display:none) karena Safari menolak PiP untuk video tersembunyi.
    video.style.cssText =
      'position:fixed;right:0;bottom:0;width:16px;height:9px;opacity:0.01;pointer-events:none;z-index:-1'
    document.body.appendChild(video)

    const remoteEl = remoteRef.current
    if (remoteEl) remoteEl.muted = true

    const timer = window.setInterval(draw, 50)
    let stopped = false
    const onEnter = () => setVideoPipActive(true)
    const onLeave = () => session.stop(false)
    const onWebkitChange = () => {
      if (video.webkitPresentationMode === 'picture-in-picture') setVideoPipActive(true)
      else session.stop(false)
    }
    session.stop = (exit = true, notify = true) => {
      if (stopped) return
      stopped = true
      window.clearInterval(timer)
      video.removeEventListener('enterpictureinpicture', onEnter)
      video.removeEventListener('leavepictureinpicture', onLeave)
      video.removeEventListener('webkitpresentationmodechanged', onWebkitChange)
      if (exit) {
        if (document.pictureInPictureElement === video) {
          void document.exitPictureInPicture().catch(() => {})
        }
        if (video.webkitPresentationMode === 'picture-in-picture') {
          video.webkitSetPresentationMode?.('inline')
        }
      }
      video.pause()
      video.srcObject = null
      video.remove()
      for (const src of [remoteSrc, localSrc]) {
        src.pause()
        src.srcObject = null
        src.remove()
      }
      canvasStream.getTracks().forEach((track) => track.stop())
      if (videoPipRef.current === session) videoPipRef.current = null
      if (remoteEl) remoteEl.muted = localBigRef.current
      if (notify) setVideoPipActive(false)
    }
    videoPipRef.current = session
    setVideoPipActive(true)
    video.addEventListener('enterpictureinpicture', onEnter)
    video.addEventListener('leavepictureinpicture', onLeave)
    video.addEventListener('webkitpresentationmodechanged', onWebkitChange)

    void video.play().catch(() => {})
    if (
      typeof video.webkitSetPresentationMode === 'function' &&
      typeof video.webkitSupportsPresentationMode === 'function'
    ) {
      let attempts = 0
      const tryEnter = () => {
        if (stopped) return
        if (video.webkitSupportsPresentationMode?.('picture-in-picture')) {
          if (video.webkitPresentationMode !== 'picture-in-picture') {
            video.webkitSetPresentationMode?.('picture-in-picture')
          }
          return
        }
        if (++attempts < 20) window.setTimeout(tryEnter, 100)
        else session.stop(false)
      }
      tryEnter()
    } else if (typeof video.requestPictureInPicture === 'function') {
      void video.requestPictureInPicture().catch(() => session.stop(false))
    } else {
      session.stop(false)
    }
  }

  function toggleVideoPip() {
    if (videoPipRef.current) {
      videoPipRef.current.stop(true)
      return
    }
    enterVideoPip()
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
    const video = remoteRef.current
    if (call.phase !== 'active' || !video) {
      setVideoPipSupported(false)
      return
    }
    const check = () => setVideoPipSupported(supportsVideoPip(video))
    check()
    video.addEventListener('loadedmetadata', check)
    video.addEventListener('playing', check)
    return () => {
      video.removeEventListener('loadedmetadata', check)
      video.removeEventListener('playing', check)
    }
  }, [call.phase])

  useEffect(() => {
    if (call.phase === 'active') return
    videoPipRef.current?.stop(true)
  }, [call.phase])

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
      videoPipRef.current?.stop(false, false)
      pipRootRef.current?.unmount()
      pipRootRef.current = null
      pipWinRef.current?.close()
      pipWinRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!localRef.current) return
    localRef.current.srcObject =
      call.phase === 'active' && localBig ? call.remoteStream : call.localStream
  }, [call.localStream, call.remoteStream, call.phase, localBig])

  useEffect(() => {
    if (remoteRef.current) {
      remoteRef.current.srcObject = localBig ? call.localStream : call.remoteStream
    }
  }, [call.localStream, call.remoteStream, call.phase, localBig])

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
        onClick={wakeControls}
        className="fixed inset-0 z-50 flex flex-col bg-neutral-950 text-white"
      >
          <div className="relative min-h-0 flex-1 bg-black">
          <video
            ref={remoteRef}
            autoPlay
            playsInline
            muted={localBig || videoPipActive}
            className="size-full object-cover"
            aria-label={localBig ? 'Video kamu' : `Video ${name}`}
          />
          {!(localBig ? call.localStream : call.remoteStream) ? (
            <p className="absolute inset-0 flex items-center justify-center text-sm text-white/70">
              Menghubungkan video…
            </p>
          ) : null}
          {bigCameraOff ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <Avatar className="size-28 ring-4 ring-white/15">
                {bigUser?.avatar_url ? (
                  <AvatarImage src={assetUrl(bigUser.avatar_url)} alt="" />
                ) : null}
                <AvatarFallback className="bg-white/10 text-3xl text-white">
                  {initials(bigUser?.display_name ?? '?')}
                </AvatarFallback>
              </Avatar>
            </div>
          ) : null}
          {controlsVisible ? (
            <div className="absolute inset-x-0 top-0 bg-gradient-to-b from-black/70 to-transparent px-3 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))]">
            <div className="relative flex min-h-10 items-center justify-center">
              {pipSupported || (videoPipSupported && (!localBig || videoPipActive)) ? (
                <button
                  type="button"
                  onClick={() => {
                    if (pipSupported) {
                      if (pipOpen) closePip()
                      else void openPip()
                      return
                    }
                    toggleVideoPip()
                  }}
                  aria-label={
                    pipOpen || videoPipActive ? 'Tutup mode floating' : 'Buka mode floating'
                  }
                  aria-pressed={pipOpen || videoPipActive}
                  className={cn(
                    'absolute top-1/2 left-0 z-10 flex size-9 -translate-y-1/2 items-center justify-center rounded-full transition-colors',
                    pipOpen || videoPipActive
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
          ) : null}
          <div
            ref={previewBoxRef}
            onPointerDown={onPreviewPointerDown}
            onPointerMove={onPreviewPointerMove}
            onPointerUp={onPreviewPointerUp}
            onPointerCancel={onPreviewPointerCancel}
            style={dragPos ? { left: dragPos.x, top: dragPos.y } : undefined}
            className={cn(
              'absolute z-20 h-36 w-28 touch-none overflow-hidden rounded-xl border border-white/20 shadow-lg sm:h-44 sm:w-32',
              dragPos
                ? 'cursor-grabbing'
                : cn(
                    'cursor-grab',
                    previewCorner === 'tl' || previewCorner === 'bl' ? 'left-3' : 'right-3',
                    previewCorner === 'tl' || previewCorner === 'tr'
                      ? 'top-[calc(0.75rem+env(safe-area-inset-top))]'
                      : controlsVisible
                        ? 'bottom-24'
                        : 'bottom-[calc(0.75rem+env(safe-area-inset-bottom))]',
                  ),
            )}
          >
            <video
              ref={localRef}
              autoPlay
              playsInline
              muted={!localBig}
              className="size-full object-cover"
              aria-label={localBig ? `Video ${name}` : 'Video kamu'}
            />
            {smallCameraOff ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black">
                <Avatar className="size-16">
                  {smallUser?.avatar_url ? (
                    <AvatarImage src={assetUrl(smallUser.avatar_url)} alt="" />
                  ) : null}
                  <AvatarFallback className="bg-white/10 text-lg text-white">
                    {initials(smallUser?.display_name ?? '?')}
                  </AvatarFallback>
                </Avatar>
              </div>
            ) : null}
          </div>
        </div>
        {controlsVisible ? (
          <div className="absolute inset-x-0 bottom-0 z-30 flex items-center justify-center gap-4 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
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
        ) : null}
        {timerOpen && graceLeft === null ? (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="call-timer-title"
            className="absolute inset-0 z-30 flex items-center justify-center bg-black/75 p-6"
          >
            <form
              onSubmit={saveTimer}
              className="relative w-full max-w-sm space-y-3 rounded-2xl bg-neutral-900 p-5 shadow-xl ring-1 ring-white/10"
            >
              <Button
                type="button"
                onClick={() => setTimerOpen(false)}
                aria-label="Tutup"
                className="absolute top-3 right-3 size-8 rounded-full bg-white/10 p-0 text-white hover:bg-white/20"
              >
                <X className="size-4" />
              </Button>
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
              <div className="flex gap-2">
                <Button
                  type="button"
                  onClick={() => {
                    call.cancelTimer()
                    setTimerOpen(false)
                  }}
                  disabled={timerLeft === null}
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
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-neutral-950 text-white"
    >
      {showSelfPreview ? (
        <>
          <video
            ref={localRef}
            autoPlay
            playsInline
            muted
            className="absolute inset-0 size-full -scale-x-100 object-cover"
            aria-label="Kamera kamu"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-black/20 to-black/80" />
        </>
      ) : null}
      <div
        className={cn(
          'relative z-10 flex min-h-0 flex-1 flex-col items-center px-6 text-center',
          call.phase === 'calling'
            ? 'justify-start pt-[calc(3rem+env(safe-area-inset-top))]'
            : 'justify-center gap-4',
        )}
      >
        {showSelfPreview || call.phase === 'calling' ? null : identity}
        <div
          className={cn(
            'space-y-1',
            call.phase === 'ringing' &&
              'absolute inset-x-6 top-[calc(3rem+env(safe-area-inset-top))]',
          )}
        >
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
        <div className="relative z-10 flex shrink-0 justify-center px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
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
        <div className="relative z-10 flex shrink-0 items-start justify-center gap-10 px-6 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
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
        <div className="relative z-10 flex shrink-0 justify-center px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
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
