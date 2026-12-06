export type Me = {
  id: string
  username: string | null
  email: string
  display_name: string
  avatar_url: string | null
  has_username: boolean
}

export type User = {
  id: string
  username: string | null
  display_name: string
  avatar_url: string | null
}

export type Contact = User & {
  online: boolean
}

export type ProfileNote = {
  emoji: string
  body: string
  expires_at: string
}

export type ProfileDetail = {
  user: User
  note: ProfileNote | null
}

export type ContactRequest = {
  id: number
  from: User
  created_at: string
}

export type LastMessage = {
  id: number
  sender_id: string
  body: string
  created_at: string
}

export type Conversation = {
  user: User
  last_message: LastMessage | null
  unread: number
  note: ProfileNote | null
}

export type CallStatus = 'incoming' | 'outgoing' | 'missed'

export type CallHistoryItem = {
  id: number
  user: User
  status: CallStatus
  started_at: string
}

export type Message = {
  id: number
  sender_id: string
  receiver_id: string
  body: string
  created_at: string
  delivered_at: string | null
  read_at: string | null
}

export type ClientFrame =
  | {
      type: 'chat'
      to: string
      payload: { client_msg_id: string; body: string }
    }
  | {
      type: 'read'
      to: string
      payload: { up_to_id: number }
    }
  | {
      type: 'offer'
      to: string
      payload: { sdp: string }
    }
  | {
      type: 'answer'
      to: string
      payload: { sdp: string }
    }
  | {
      type: 'ice-candidate'
      to: string
      payload: { candidate: RTCIceCandidateInit }
    }
  | {
      type: 'call-end'
      to: string
      payload: { reason: 'hangup' | 'reject' }
    }
  | {
      type: 'call-timer'
      to: string
      payload: { minutes: number }
    }
  | {
      type: 'call-timer-cancel'
      to: string
    }
  | {
      type: 'call-camera'
      to: string
      payload: { on: boolean }
    }

export type ServerFrame =
  | {
      type: 'chat'
      from: string
      payload: {
        id: number
        client_msg_id?: string
        body: string
        created_at: string
      }
    }
  | {
      type: 'read'
      from: string
      payload: { up_to_id: number }
    }
  | {
      type: 'delivered'
      from: string
      payload: { up_to_id: number }
    }
  | {
      type: 'presence'
      payload: { user_id: string; online: boolean }
    }
  | {
      type: 'error'
      payload: { code: string; message: string }
    }
  | {
      type: 'offer' | 'answer'
      from: string
      payload: { sdp: string }
    }
  | {
      type: 'ice-candidate'
      from: string
      payload: { candidate: RTCIceCandidateInit }
    }
  | {
      type: 'call-unavailable'
      to: string
      payload: { reason: 'offline' | 'busy' }
    }
  | {
      type: 'call-end'
      from: string
      payload: { reason: 'timeout' | 'disconnected' | 'hangup' | 'reject' | 'timer' }
    }
  | {
      type: 'call-timer-set' | 'call-timer-expired'
      payload: { seconds: number }
    }
  | {
      type: 'call-timer-clear'
    }
  | {
      type: 'call-camera'
      from: string
      payload: { on: boolean }
    }
  | {
      type: 'contact-request'
    }
  | {
      type: 'note'
      from: string
      payload: { note: ProfileNote | null }
    }
