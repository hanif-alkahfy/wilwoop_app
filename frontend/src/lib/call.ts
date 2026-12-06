import { useCallback, useEffect, useRef, useState } from 'react'
import { socket } from '@/lib/socket'

export type CallPhase = 'idle' | 'calling' | 'ringing' | 'active' | 'ended'

export type Call = {
  phase: CallPhase
  peerId: string | null
  localStream: MediaStream | null
  remoteStream: MediaStream | null
  muted: boolean
  cameraOff: boolean
  peerCameraOff: boolean
  startedAt: number | null
  timerEndsAt: number | null
  graceEndsAt: number | null
  notice: string | null
  start: (peerId: string) => void
  accept: () => void
  reject: () => void
  hangup: () => void
  dismiss: () => void
  toggleMute: () => void
  toggleCamera: () => void
  setTimer: (minutes: number) => void
  cancelTimer: () => void
}

const ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }]
const IN_CALL: readonly CallPhase[] = ['calling', 'ringing', 'active']
const NO_MEDIA = 'Video call butuh koneksi aman (HTTPS). Buka aplikasi lewat https://, bukan IP LAN http.'

// getUserMedia hanya tersedia di secure context; di http LAN (HP) navigator.mediaDevices undefined.
async function requestMedia(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error(NO_MEDIA)
  return navigator.mediaDevices.getUserMedia({ audio: true, video: true })
}

function mediaError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Izin kamera dan mikrofon ditolak. Aktifkan izin di browser lalu coba lagi.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'Kamera atau mikrofon tidak ditemukan di perangkat ini.'
  }
  if (name === 'NotReadableError') return 'Kamera sedang dipakai aplikasi lain.'
  return err instanceof Error && err.message
    ? err.message
    : 'Tidak bisa memulai kamera dan mikrofon.'
}

async function flushIce(pc: RTCPeerConnection, queue: RTCIceCandidateInit[]) {
  for (const candidate of queue.splice(0)) {
    try {
      await pc.addIceCandidate(candidate)
    } catch {
      // kandidat usang dari percobaan sebelumnya boleh diabaikan
    }
  }
}

export function useCall(meId: string): Call {
  const [phase, setPhase] = useState<CallPhase>('idle')
  const [peerId, setPeerId] = useState<string | null>(null)
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null)
  const [muted, setMuted] = useState(false)
  const [cameraOff, setCameraOff] = useState(false)
  const [peerCameraOff, setPeerCameraOff] = useState(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [timerEndsAt, setTimerEndsAt] = useState<number | null>(null)
  const [graceEndsAt, setGraceEndsAt] = useState<number | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const phaseRef = useRef<CallPhase>('idle')
  const peerRef = useRef<string | null>(null)
  const pcRef = useRef<RTCPeerConnection | null>(null)
  const localRef = useRef<MediaStream | null>(null)
  const mutedRef = useRef(false)
  const cameraOffRef = useRef(false)
  const pendingOfferRef = useRef<RTCSessionDescriptionInit | null>(null)
  const queuedIceRef = useRef<RTCIceCandidateInit[]>([])
  const previewRef = useRef<Promise<MediaStream | null> | null>(null)

  const movePhase = useCallback((next: CallPhase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  const teardown = useCallback(() => {
    const pc = pcRef.current
    pcRef.current = null
    if (pc) {
      pc.onicecandidate = null
      pc.ontrack = null
      pc.onconnectionstatechange = null
      pc.close()
    }
    localRef.current?.getTracks().forEach((track) => track.stop())
    localRef.current = null
    pendingOfferRef.current = null
    queuedIceRef.current = []
    previewRef.current = null
    setLocalStream(null)
    setRemoteStream(null)
    setPeerCameraOff(false)
  }, [])

  const finish = useCallback(
    (nextNotice: string | null) => {
      teardown()
      mutedRef.current = false
      cameraOffRef.current = false
      setMuted(false)
      setCameraOff(false)
      setStartedAt(null)
      setTimerEndsAt(null)
      setGraceEndsAt(null)
      setNotice(nextNotice)
      movePhase(nextNotice ? 'ended' : 'idle')
      if (!nextNotice) {
        peerRef.current = null
        setPeerId(null)
      }
    },
    [movePhase, teardown],
  )

  const sendEnd = useCallback((reason: 'hangup' | 'reject' = 'hangup') => {
    const peer = peerRef.current
    if (peer) socket.send({ type: 'call-end', to: peer, payload: { reason } })
  }, [])

  const openPc = useCallback(
    (peer: string) => {
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS })
      pc.onicecandidate = (event) => {
        if (!event.candidate) return
        socket.send({
          type: 'ice-candidate',
          to: peer,
          payload: { candidate: event.candidate.toJSON() },
        })
      }
      pc.ontrack = (event) => {
        setRemoteStream(
          (prev) =>
            event.streams[0] ??
            new MediaStream([...(prev?.getTracks() ?? []), event.track]),
        )
      }
      pc.onconnectionstatechange = () => {
        if (pc.connectionState !== 'failed' || pcRef.current !== pc) return
        sendEnd('hangup')
        finish('Koneksi panggilan gagal.')
      }
      pcRef.current = pc
    },
    [finish, sendEnd],
  )

  // Ambil kamera + mikrofon saat dering supaya layar panggilan masuk menampilkan preview.
  const armPreview = useCallback((peer: string) => {
    if (localRef.current) return
    previewRef.current = requestMedia()
      .then((stream) => {
        if (phaseRef.current !== 'ringing' || peerRef.current !== peer) {
          stream.getTracks().forEach((track) => track.stop())
          return null
        }
        localRef.current = stream
        setLocalStream(stream)
        return stream
      })
      .catch(() => null)
  }, [])

  const start = useCallback(
    async (peer: string) => {
      if (IN_CALL.includes(phaseRef.current)) return
      peerRef.current = peer
      setPeerId(peer)
      setNotice(null)
      setStartedAt(null)
      setTimerEndsAt(null)
      setGraceEndsAt(null)
      mutedRef.current = false
      cameraOffRef.current = false
      setMuted(false)
      setCameraOff(false)
      movePhase('calling')

      try {
        const stream = await requestMedia()
        if (phaseRef.current !== 'calling' || peerRef.current !== peer) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        localRef.current = stream
        setLocalStream(stream)
        openPc(peer)
        const pc = pcRef.current
        if (!pc) return
        stream.getTracks().forEach((track) => pc.addTrack(track, stream))
        const offer = await pc.createOffer()
        await pc.setLocalDescription(offer)
        if (!socket.send({ type: 'offer', to: peer, payload: { sdp: offer.sdp ?? '' } })) {
          throw new Error('Koneksi terputus. Panggilan tidak terkirim.')
        }
      } catch (err) {
        if (phaseRef.current !== 'calling') return
        sendEnd('hangup')
        finish(mediaError(err))
      }
    },
    [finish, movePhase, openPc, sendEnd],
  )

  const accept = useCallback(async () => {
    const peer = peerRef.current
    const offer = pendingOfferRef.current
    if (!peer || !offer || phaseRef.current !== 'ringing') return

    try {
      let stream = localRef.current
      if (!stream) stream = await (previewRef.current ?? null)
      if (!stream) {
        if (phaseRef.current !== 'ringing') return
        stream = await requestMedia()
      }
      previewRef.current = null
      if (phaseRef.current !== 'ringing') {
        if (localRef.current !== stream) stream.getTracks().forEach((track) => track.stop())
        return
      }
      localRef.current = stream
      setLocalStream(stream)
      openPc(peer)
      const pc = pcRef.current
      if (!pc) return
      stream.getTracks().forEach((track) => pc.addTrack(track, stream))
      await pc.setRemoteDescription(offer)
      pendingOfferRef.current = null
      await flushIce(pc, queuedIceRef.current)
      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      if (!socket.send({ type: 'answer', to: peer, payload: { sdp: answer.sdp ?? '' } })) {
        throw new Error('Koneksi terputus. Panggilan tidak bisa dijawab.')
      }
      setStartedAt(Date.now())
      movePhase('active')
    } catch (err) {
      if (phaseRef.current !== 'ringing') return
      sendEnd('hangup')
      finish(mediaError(err))
    }
  }, [finish, movePhase, openPc, sendEnd])

  const reject = useCallback(() => {
    if (phaseRef.current !== 'ringing') return
    sendEnd('reject')
    finish(null)
  }, [finish, sendEnd])

  const hangup = useCallback(() => {
    if (!IN_CALL.includes(phaseRef.current)) return
    sendEnd('hangup')
    finish(null)
  }, [finish, sendEnd])

  const dismiss = useCallback(() => {
    if (phaseRef.current !== 'ended') return
    finish(null)
  }, [finish])

  const toggleMute = useCallback(() => {
    const stream = localRef.current
    if (!stream) return
    const next = !mutedRef.current
    mutedRef.current = next
    stream.getAudioTracks().forEach((track) => {
      track.enabled = !next
    })
    setMuted(next)
  }, [])

  const toggleCamera = useCallback(() => {
    const stream = localRef.current
    if (!stream) return
    const next = !cameraOffRef.current
    cameraOffRef.current = next
    stream.getVideoTracks().forEach((track) => {
      track.enabled = !next
    })
    setCameraOff(next)
    const peer = peerRef.current
    if (peer) socket.send({ type: 'call-camera', to: peer, payload: { on: !next } })
  }, [])

  const setTimer = useCallback((minutes: number) => {
    const peer = peerRef.current
    if (!peer || phaseRef.current !== 'active') return
    socket.send({ type: 'call-timer', to: peer, payload: { minutes } })
  }, [])

  const cancelTimer = useCallback(() => {
    const peer = peerRef.current
    if (!peer) return
    socket.send({ type: 'call-timer-cancel', to: peer })
  }, [])

  useEffect(() => {
    return socket.onFrame((frame) => {
      const peer = peerRef.current

      if (frame.type === 'offer') {
        if (frame.from === meId) return
        if (IN_CALL.includes(phaseRef.current)) {
          socket.send({ type: 'call-end', to: frame.from, payload: { reason: 'hangup' } })
          return
        }
        pendingOfferRef.current = { type: 'offer', sdp: frame.payload.sdp }
        queuedIceRef.current = []
        peerRef.current = frame.from
        setPeerId(frame.from)
        setNotice(null)
        setStartedAt(null)
        setTimerEndsAt(null)
        setGraceEndsAt(null)
        mutedRef.current = false
        cameraOffRef.current = false
        setMuted(false)
        setCameraOff(false)
        setPeerCameraOff(false)
        movePhase('ringing')
        armPreview(frame.from)
        return
      }

      if (frame.type === 'call-camera') {
        if (frame.from !== peer) return
        setPeerCameraOff(!frame.payload.on)
        return
      }

      if (frame.type === 'answer') {
        const pc = pcRef.current
        if (frame.from !== peer || !pc || phaseRef.current !== 'calling') return
        void (async () => {
          try {
            await pc.setRemoteDescription({ type: 'answer', sdp: frame.payload.sdp })
            await flushIce(pc, queuedIceRef.current)
            setStartedAt(Date.now())
            movePhase('active')
          } catch {
            sendEnd('hangup')
            finish('Gagal menyambungkan panggilan.')
          }
        })()
        return
      }

      if (frame.type === 'ice-candidate') {
        if (frame.from !== peer) return
        const pc = pcRef.current
        if (!pc || !pc.remoteDescription) {
          queuedIceRef.current.push(frame.payload.candidate)
          return
        }
        void pc.addIceCandidate(frame.payload.candidate).catch(() => {})
        return
      }

      if (frame.type === 'call-unavailable') {
        if (!IN_CALL.includes(phaseRef.current)) return
        finish(
          frame.payload.reason === 'offline'
            ? 'Kontak sedang offline.'
            : 'Kontak sedang dalam panggilan lain.',
        )
        return
      }

      if (frame.type === 'call-timer-set') {
        if (!IN_CALL.includes(phaseRef.current)) return
        setGraceEndsAt(null)
        setTimerEndsAt(Date.now() + frame.payload.seconds * 1000)
        return
      }

      if (frame.type === 'call-timer-expired') {
        if (phaseRef.current !== 'active') return
        setTimerEndsAt(null)
        setGraceEndsAt(Date.now() + frame.payload.seconds * 1000)
        return
      }

      if (frame.type === 'call-timer-clear') {
        setTimerEndsAt(null)
        setGraceEndsAt(null)
        return
      }

      if (frame.type === 'call-end') {
        if (frame.from !== peer || !IN_CALL.includes(phaseRef.current)) return
        finish(
          frame.payload.reason === 'timeout'
            ? 'Panggilan tidak dijawab.'
            : frame.payload.reason === 'reject'
              ? 'Panggilan ditolak.'
              : frame.payload.reason === 'disconnected'
                ? 'Koneksi terputus.'
                : frame.payload.reason === 'timer'
                  ? 'Panggilan diakhiri otomatis karena timer.'
                  : 'Panggilan diakhiri.',
        )
      }
    })
  }, [armPreview, finish, meId, movePhase, sendEnd])

  // Sinyal panggilan butuh WebSocket; kalau putus, akhiri daripada menggantung.
  useEffect(() => {
    return socket.onStatus((status) => {
      if (status === 'offline' && IN_CALL.includes(phaseRef.current)) {
        finish('Koneksi terputus.')
      }
    })
  }, [finish])

  useEffect(() => {
    const mark = () => {
      if (!IN_CALL.includes(phaseRef.current)) return
      const peer = peerRef.current
      if (!peer) return
      try {
        sessionStorage.setItem(
          'wilwoop:call-interrupted',
          JSON.stringify({ peerId: peer, at: Date.now() }),
        )
      } catch {
        // sessionStorage bisa diblokir; abaikan
      }
    }
    window.addEventListener('beforeunload', mark)
    window.addEventListener('pagehide', mark)
    return () => {
      window.removeEventListener('beforeunload', mark)
      window.removeEventListener('pagehide', mark)
    }
  }, [])

  useEffect(() => {
    return () => {
      if (IN_CALL.includes(phaseRef.current)) {
        const peer = peerRef.current
        if (peer) socket.send({ type: 'call-end', to: peer, payload: { reason: 'hangup' } })
      }
      teardown()
    }
  }, [teardown])

  return {
    phase,
    peerId,
    localStream,
    remoteStream,
    muted,
    cameraOff,
    peerCameraOff,
    startedAt,
    timerEndsAt,
    graceEndsAt,
    notice,
    start,
    accept,
    reject,
    hangup,
    dismiss,
    toggleMute,
    toggleCamera,
    setTimer,
    cancelTimer,
  }
}
