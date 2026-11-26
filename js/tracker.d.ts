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

export interface ListenOptions {
  url?: string
  onProgress?: (loaded: number, total: number) => void
  onUpdate?: (view: TrackResult) => void
}

export interface SentenceSession {
  update(transcript: string): TrackResult
  finish(transcript?: string): TrackResult
  listen(options?: ListenOptions): Promise<() => void>
}

export function trackSentence(text: string): SentenceSession
