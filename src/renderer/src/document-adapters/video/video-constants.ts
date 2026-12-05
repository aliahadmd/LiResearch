import type { VideoBookmarkColor } from '@shared/contracts'

export const PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const
export const FRAME_STEP_SECONDS = 1 / 30
export const ZOOM_LEVELS = [1, 1.5, 2, 3] as const
export const AUDIO_GAIN_PRESETS = [1, 1.5, 2, 3] as const
export type SubtitleSize = 'small' | 'normal' | 'large'
export type VideoDrawerTab = 'bookmarks' | 'transcript' | 'queue' | 'note'

export interface VideoPlayerPreferences {
  drawerOpen: boolean
  drawerRatio: number
  drawerTab: VideoDrawerTab
  volume: number
  muted: boolean
  subtitlesEnabled: boolean
  subtitleSize: SubtitleSize
  audioGain: number
  monoAudio: boolean
  autoPauseOnBookmark: boolean
}

export const VIDEO_PREFS_STORAGE_KEY = 'liresearch-video-player-prefs'
const LEGACY_DRAWER_RATIO_STORAGE_KEY = 'liresearch-video-drawer-ratio'

export const DEFAULT_VIDEO_PLAYER_PREFERENCES: VideoPlayerPreferences = {
  drawerOpen: true,
  drawerRatio: 36,
  drawerTab: 'bookmarks',
  volume: 1,
  muted: false,
  subtitlesEnabled: true,
  subtitleSize: 'normal',
  audioGain: 1,
  monoAudio: false,
  autoPauseOnBookmark: true
}

function isVideoDrawerTab(value: unknown): value is VideoDrawerTab {
  return value === 'bookmarks' || value === 'transcript' || value === 'queue' || value === 'note'
}

function isSubtitleSize(value: unknown): value is SubtitleSize {
  return value === 'small' || value === 'normal' || value === 'large'
}

export function readStoredVideoPreferences(): VideoPlayerPreferences {
  const result: VideoPlayerPreferences = { ...DEFAULT_VIDEO_PLAYER_PREFERENCES }
  try {
    const legacyRatioRaw = window.localStorage.getItem(LEGACY_DRAWER_RATIO_STORAGE_KEY)
    const legacyRatio = legacyRatioRaw ? Number(legacyRatioRaw) : Number.NaN
    if (Number.isFinite(legacyRatio) && legacyRatio >= 26 && legacyRatio <= 52) {
      result.drawerRatio = legacyRatio
    }

    const raw = window.localStorage.getItem(VIDEO_PREFS_STORAGE_KEY)
    if (!raw) return result
    const parsed = JSON.parse(raw) as Partial<Record<keyof VideoPlayerPreferences, unknown>>
    if (typeof parsed.drawerOpen === 'boolean') result.drawerOpen = parsed.drawerOpen
    if (typeof parsed.drawerRatio === 'number' && Number.isFinite(parsed.drawerRatio)) {
      result.drawerRatio = Math.min(52, Math.max(26, parsed.drawerRatio))
    }
    if (isVideoDrawerTab(parsed.drawerTab)) result.drawerTab = parsed.drawerTab
    if (typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)) {
      result.volume = Math.min(1, Math.max(0, parsed.volume))
    }
    if (typeof parsed.muted === 'boolean') result.muted = parsed.muted
    if (typeof parsed.subtitlesEnabled === 'boolean') result.subtitlesEnabled = parsed.subtitlesEnabled
    if (isSubtitleSize(parsed.subtitleSize)) result.subtitleSize = parsed.subtitleSize
    if (typeof parsed.audioGain === 'number' && Number.isFinite(parsed.audioGain)) {
      result.audioGain = Math.min(3, Math.max(1, parsed.audioGain))
    }
    if (typeof parsed.monoAudio === 'boolean') result.monoAudio = parsed.monoAudio
    if (typeof parsed.autoPauseOnBookmark === 'boolean') result.autoPauseOnBookmark = parsed.autoPauseOnBookmark
  } catch {
    // Ignore malformed or restricted localStorage environments.
  }
  return result
}

export function writeStoredVideoPreferences(prefs: VideoPlayerPreferences): void {
  try {
    window.localStorage.setItem(VIDEO_PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Ignore storage persistence errors.
  }
}

export const COLOR_STYLES: Record<VideoBookmarkColor, {
  label: string
  dot: string
  badge: string
  pin: string
  range: string
}> = {
  default: {
    label: 'Note',
    dot: 'bg-foreground-muted',
    badge: 'border-border bg-surface text-foreground-soft',
    pin: 'bg-white border-black/45',
    range: 'bg-white/40'
  },
  indigo: {
    label: 'Key point',
    dot: 'bg-indigo-500',
    badge: 'border-indigo-500/35 bg-indigo-500/12 text-indigo-600 dark:text-indigo-300',
    pin: 'bg-indigo-400 border-indigo-950/60',
    range: 'bg-indigo-400/50'
  },
  amber: {
    label: 'Quote',
    dot: 'bg-amber-500',
    badge: 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300',
    pin: 'bg-amber-400 border-amber-950/60',
    range: 'bg-amber-400/50'
  },
  emerald: {
    label: 'Action',
    dot: 'bg-emerald-500',
    badge: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
    pin: 'bg-emerald-400 border-emerald-950/60',
    range: 'bg-emerald-400/50'
  },
  rose: {
    label: 'Verify',
    dot: 'bg-rose-500',
    badge: 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
    pin: 'bg-rose-400 border-rose-950/60',
    range: 'bg-rose-400/50'
  }
}

export const VIDEO_SHORTCUTS: ReadonlyArray<{ keys: string; label: string }> = [
  { keys: 'Space / K', label: 'Play or pause' },
  { keys: 'Hold Space', label: 'Temporary 2× speed' },
  { keys: 'J / L / ← / →', label: 'Seek -5s / +5s' },
  { keys: ', / .', label: 'Step frame (paused)' },
  { keys: '0 – 9', label: 'Jump to 0% – 90%' },
  { keys: '↑ / ↓', label: 'Volume ±5%' },
  { keys: '[ / ]', label: 'Slower / faster speed' },
  { keys: 'B / ⌘B', label: 'New bookmark at time' },
  { keys: 'I / O', label: 'Mark clip In / Out' },
  { keys: 'Shift + ← / →', label: 'Previous / next bookmark' },
  { keys: 'Shift + P / N', label: 'Previous / next video in folder' },
  { keys: 'A', label: 'Toggle clip loop' },
  { keys: '⌘⇧C', label: 'Copy Markdown #t= link' },
  { keys: 'C', label: 'Toggle subtitles' },
  { keys: 'M / P / F', label: 'Mute / PiP / Fullscreen' }
]

export function compactNoteLocationLabel(displayPath: string): string {
  const parts = displayPath.split(' / ').map((part) => part.trim()).filter(Boolean)
  if (parts.length <= 2) return displayPath
  return `${parts[parts.length - 2]} / ${parts[parts.length - 1]}`
}

export function formatAspectRatio(width: number, height: number): string {
  if (!width || !height) return ''
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))
  const divisor = gcd(Math.round(width), Math.round(height))
  const w = Math.round(width / divisor)
  const h = Math.round(height / divisor)
  if (w <= 32 && h <= 32) return `${w}:${h}`
  return `${(width / height).toFixed(2)}:1`
}
