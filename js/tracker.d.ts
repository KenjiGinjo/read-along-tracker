export type WordStatus = 'pending' | 'preview' | 'matched' | 'missed' | 'wrong'

export interface TrackedWord {
  text: string
  status: WordStatus
  heard?: string
  unclear?: true
}

export interface ExtraWord {
  text: string
  at: number
  unclear?: true
}

export interface TrackResult {
  words: TrackedWord[]
  extras: ExtraWord[]
}

export interface SentenceSession {
  update(transcript: string): TrackResult
  finish(transcript?: string): TrackResult
}

export function trackSentence(text: string): SentenceSession
