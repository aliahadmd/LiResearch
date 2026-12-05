import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent
} from 'react'
import { toast } from 'sonner'
import {
  AlertCircle,
  Bookmark,
  BookmarkPlus,
  Camera,
  Check,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  Link2,
  ListVideo,
  Maximize,
  Minimize,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  Scissors,
  Search,
  SkipBack,
  SkipForward,
  Subtitles,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { MarkdownContent } from '@renderer/components/MarkdownContent'
import { useContainerSize } from '@renderer/hooks/use-container-size'
import { useEffectiveDarkMode } from '@renderer/hooks/use-effective-dark-mode'
import { cn } from '@renderer/lib/cn'
import { useAppStore } from '@renderer/store/app-store'
import {
  VIDEO_BOOKMARK_COLORS,
  type VideoBookmark,
  type VideoBookmarkColor,
  type VideoMediaCapabilities,
  type VideoNotesState,
  type VideoPlaylistState,
  type VideoSubtitleTrack
} from '@shared/contracts'
import {
  buildVideoTimestampMarkdownLink,
  formatBookmarksAsCsv,
  formatChaptersAsWebVtt,
  formatChaptersAsYouTube,
  formatVideoTimeRange,
  formatVideoTimestamp,
  parseVideoTimestampInput,
  parseWebVttCues,
  shiftWebVttTimestamps,
  type SubtitleCue
} from '@shared/video-notes'
import type { DocumentAdapterProps } from './registry'
import { registerDocumentRuntime } from './runtime'
import { VideoBookmarkCard } from './video/VideoBookmarkCard'
import { VideoPlaylistPane } from './video/VideoPlaylistPane'
import { VideoStagePopovers } from './video/VideoStagePopovers'
import { VideoTimeline } from './video/VideoTimeline'
import { VideoTranscriptPane } from './video/VideoTranscriptPane'
import {
  COLOR_STYLES,
  FRAME_STEP_SECONDS,
  PLAYBACK_RATES,
  compactNoteLocationLabel,
  readStoredVideoPreferences,
  writeStoredVideoPreferences,
  type SubtitleSize,
  type VideoDrawerTab
} from './video/video-constants'

interface ComposerState {
  editingId?: string
  startInput: string
  endInput: string
  title: string
  body: string
  color: VideoBookmarkColor
  preview: boolean
}

type VideoLayoutMode = 'horizontal' | 'vertical' | 'tabbed'

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export function VideoDocument({ document }: DocumentAdapterProps): React.JSX.Element {
  const dark = useEffectiveDarkMode()
  const selectedProjectId = useAppStore((state) => state.selectedProjectId)
  const notesSyncVersion = useAppStore((state) => state.notesSyncVersion)
  const videoAutoPlayNext = useAppStore((state) => state.settings.videoAutoPlayNext)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const openRelativeDocument = useAppStore((state) => state.openRelativeDocument)
  const openVideoNotes = useAppStore((state) => state.openVideoNotes)
  const openSiblingVideo = useAppStore((state) => state.openSiblingVideo)
  const consumePendingVideoAutoPlay = useAppStore((state) => state.consumePendingVideoAutoPlay)

  const workspaceRef = useRef<HTMLDivElement>(null)
  const splitContainerRef = useRef<HTMLDivElement>(null)
  const fullscreenRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const timecodeRef = useRef<HTMLSpanElement>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const bodyTextareaRef = useRef<HTMLTextAreaElement>(null)
  const fullscreenQuickTitleRef = useRef<HTMLInputElement>(null)

  const pendingSeekRef = useRef<{ fileId: string; startSeconds: number; endSeconds?: number } | null>(null)
  const pendingAutoPlayRef = useRef<string | null>(null)
  const loadedSessionUrlRef = useRef<string | null>(null)
  const previousVideoKeyRef = useRef<string | null>(null)
  const liveSnapshotRef = useRef<{
    fileId: string
    currentTime: number
    duration: number
    playbackRate: number
  }>({
    fileId: document.id,
    currentTime: 0,
    duration: 0,
    playbackRate: 1
  })
  const lastSavedPlaybackRef = useRef<{ position: number; rate: number; at: number }>({
    position: 0,
    rate: 1,
    at: 0
  })
  const osdTimerRef = useRef<number | undefined>(undefined)
  const hudIdleTimerRef = useRef<number | undefined>(undefined)
  const scrubbingRef = useRef(false)
  const spaceHoldRef = useRef<{
    timer?: number
    boosted: boolean
    previousRate: number
  }>({ boosted: false, previousRate: 1 })

  // Lazy Web Audio API graph for gain boost (100%–300%) & mono downmix.
  const audioGraphRef = useRef<{
    ctx: AudioContext
    source: MediaElementAudioSourceNode
    gain: GainNode
  } | null>(null)

  // Panning state when stage is zoomed > 1x.
  const panDragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
  } | null>(null)
  const suppressNextStageClickRef = useRef(false)

  // Split handle drag state (rAF coalesced).
  const splitDragRef = useRef<{
    pointerId: number
    frame: number | null
    pendingRatio: number | null
  }>({ pointerId: -1, frame: null, pendingRatio: null })

  const { width: containerWidth, height: containerHeight } = useContainerSize(workspaceRef)
  const layoutMode: VideoLayoutMode = useMemo(() => {
    // In jsdom / before first measurement, default to horizontal desktop layout.
    if (containerWidth === 0 || containerHeight === 0) return 'horizontal'
    if (containerWidth < 600 || containerHeight < 560) return 'tabbed'
    if (containerWidth < 860) return 'vertical'
    return 'horizontal'
  }, [containerHeight, containerWidth])

  const [initialPrefs] = useState(readStoredVideoPreferences)

  // Low-frequency player states only — NO currentTime or hoverTime state!
  const [playing, setPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [videoDimensions, setVideoDimensions] = useState({ width: 0, height: 0 })
  const [volume, setVolume] = useState(initialPrefs.volume)
  const [muted, setMuted] = useState(initialPrefs.muted)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [fullscreen, setFullscreen] = useState(() => Boolean(window.document.fullscreenElement))
  const [hudVisible, setHudVisible] = useState(true)
  const [videoError, setVideoError] = useState<string | null>(null)
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(initialPrefs.subtitlesEnabled)
  const [selectedTrackId, setSelectedTrackId] = useState('')
  const [externalTracks, setExternalTracks] = useState<VideoSubtitleTrack[]>([])
  const [subtitleOffsetSeconds, setSubtitleOffsetSeconds] = useState(0)
  const [subtitleSize, setSubtitleSize] = useState<SubtitleSize>(initialPrefs.subtitleSize)
  const [playlist, setPlaylist] = useState<VideoPlaylistState | null>(null)
  const [upNextCountdown, setUpNextCountdown] = useState<{ siblingName: string; secondsLeft: number } | null>(null)
  const [resumedBannerSeconds, setResumedBannerSeconds] = useState<number | null>(null)
  const [capabilities, setCapabilities] = useState<VideoMediaCapabilities | null>(null)
  const [playbackQuality, setPlaybackQuality] = useState<{ dropped: number; total: number } | null>(null)
  const [loopRange, setLoopRange] = useState<{ startSeconds: number; endSeconds: number; label: string } | null>(null)
  const [clipMark, setClipMark] = useState<{ inSeconds: number | null; outSeconds: number | null }>({
    inSeconds: null,
    outSeconds: null
  })
  const [osd, setOsd] = useState<{ id: number; text: string } | null>(null)

  // Audio boost & stage transform controls.
  const [audioGain, setAudioGain] = useState(initialPrefs.audioGain)
  const [monoAudio, setMonoAudio] = useState(initialPrefs.monoAudio)
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [pan, setPan] = useState({ x: 0, y: 0 })

  // Active indices updated ONLY when the active bookmark/cue actually changes.
  const [activeBookmarkId, setActiveBookmarkId] = useState<string | null>(null)
  const [activeCueIndex, setActiveCueIndex] = useState(-1)
  // Updated at most 1 Hz ONLY while bookmarks.length === 0 so empty CTA displays current time.
  const [emptyCtaSecond, setEmptyCtaSecond] = useState(0)

  // Drawer & notes state (preferences persisted across videos and restarts).
  const [drawerOpen, setDrawerOpen] = useState(initialPrefs.drawerOpen)
  const [drawerRatio, setDrawerRatio] = useState<number>(initialPrefs.drawerRatio)
  const [drawerTab, setDrawerTab] = useState<VideoDrawerTab>(initialPrefs.drawerTab)
  const [compactActiveView, setCompactActiveView] = useState<'video' | 'notes'>('video')
  const [autoPauseOnBookmark, setAutoPauseOnBookmark] = useState(initialPrefs.autoPauseOnBookmark)
  const [notesState, setNotesState] = useState<VideoNotesState | null>(null)
  const [loadingNotes, setLoadingNotes] = useState(true)
  const [savingBookmark, setSavingBookmark] = useState(false)
  const [capturingFrame, setCapturingFrame] = useState(false)
  const [filterQuery, setFilterQuery] = useState('')
  const [colorFilter, setColorFilter] = useState<VideoBookmarkColor | 'all'>('all')
  const [composer, setComposer] = useState<ComposerState | null>(null)
  const [fullscreenQuickBookmark, setFullscreenQuickBookmark] = useState<{
    timeSeconds: number
    title: string
  } | null>(null)

  const playbackRateRef = useRef(playbackRate)
  playbackRateRef.current = playbackRate
  const volumeRef = useRef(volume)
  volumeRef.current = volume
  const mutedRef = useRef(muted)
  mutedRef.current = muted

  const sessionUrl = document.documentKind === 'video' ? document.session.url : ''
  const preferredProjectId = document.projectId ?? selectedProjectId ?? undefined

  // Persist user-level player preferences across video switches, tab switches, and restarts.
  useEffect(() => {
    writeStoredVideoPreferences({
      drawerOpen,
      drawerRatio,
      drawerTab,
      volume,
      muted,
      subtitlesEnabled,
      subtitleSize,
      audioGain,
      monoAudio,
      autoPauseOnBookmark
    })
  }, [audioGain, autoPauseOnBookmark, drawerOpen, drawerRatio, drawerTab, monoAudio, muted, subtitleSize, subtitlesEnabled, volume])

  // Apply persisted volume/mute whenever the <video> element mounts (or recovers from an error).
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.volume = volumeRef.current
    video.muted = mutedRef.current
  }, [videoError])

  const subtitleTracks = useMemo<VideoSubtitleTrack[]>(() => {
    const discovered: VideoSubtitleTrack[] = notesState?.subtitleTracks && notesState.subtitleTracks.length > 0
      ? notesState.subtitleTracks
      : notesState?.subtitleVtt
        ? [{
            id: 'default-vtt',
            label: notesState.subtitleLabel ?? 'Subtitles',
            format: 'vtt',
            vttContent: notesState.subtitleVtt
          }]
        : []
    return externalTracks.length > 0 ? [...discovered, ...externalTracks] : discovered
  }, [externalTracks, notesState?.subtitleLabel, notesState?.subtitleTracks, notesState?.subtitleVtt])

  const activeTrack = useMemo(
    () => subtitleTracks.find((track) => track.id === selectedTrackId) ?? subtitleTracks[0] ?? null,
    [selectedTrackId, subtitleTracks]
  )

  useEffect(() => {
    if (subtitleTracks.length > 0 && !subtitleTracks.some((track) => track.id === selectedTrackId)) {
      setSelectedTrackId(subtitleTracks[0]!.id)
    }
  }, [selectedTrackId, subtitleTracks])

  const activeShiftedVtt = useMemo(() => {
    if (!activeTrack?.vttContent) return null
    return Math.abs(subtitleOffsetSeconds) >= 0.001
      ? shiftWebVttTimestamps(activeTrack.vttContent, subtitleOffsetSeconds)
      : activeTrack.vttContent
  }, [activeTrack?.vttContent, subtitleOffsetSeconds])

  const activeCues = useMemo<SubtitleCue[]>(
    () => (activeShiftedVtt ? parseWebVttCues(activeShiftedVtt) : []),
    [activeShiftedVtt]
  )

  const subtitleBlobUrl = useMemo(() => {
    if (!activeShiftedVtt) return null
    const blob = new Blob([activeShiftedVtt], { type: 'text/vtt;charset=utf-8' })
    return URL.createObjectURL(blob)
  }, [activeShiftedVtt])

  useEffect(() => {
    return () => {
      if (subtitleBlobUrl) URL.revokeObjectURL(subtitleBlobUrl)
    }
  }, [subtitleBlobUrl])

  const showOsd = useCallback((text: string, durationMs = 650): void => {
    if (osdTimerRef.current) window.clearTimeout(osdTimerRef.current)
    setOsd({ id: Date.now(), text })
    if (durationMs > 0) {
      osdTimerRef.current = window.setTimeout(() => {
        osdTimerRef.current = undefined
        setOsd(null)
      }, durationMs)
    }
  }, [])

  const revealFullscreenHud = useCallback((): void => {
    setHudVisible(true)
    if (hudIdleTimerRef.current) window.clearTimeout(hudIdleTimerRef.current)
    if (!fullscreen || !playing || scrubbingRef.current || fullscreenQuickBookmark) return
    hudIdleTimerRef.current = window.setTimeout(() => {
      hudIdleTimerRef.current = undefined
      setHudVisible(false)
    }, 2_400)
  }, [fullscreen, fullscreenQuickBookmark, playing])

  useEffect(() => {
    if (!fullscreen || !playing || fullscreenQuickBookmark) {
      if (hudIdleTimerRef.current) window.clearTimeout(hudIdleTimerRef.current)
      setHudVisible(true)
      return
    }
    revealFullscreenHud()
    return () => {
      if (hudIdleTimerRef.current) window.clearTimeout(hudIdleTimerRef.current)
    }
  }, [fullscreen, fullscreenQuickBookmark, playing, revealFullscreenHud])

  // Apply Web Audio API GainNode + Mono downmix lazily only when user enables boost or mono.
  const applyAudioEnhancement = useCallback((nextGain: number, nextMono: boolean): void => {
    const video = videoRef.current
    if (!video) return
    if (nextGain <= 1.01 && !nextMono && !audioGraphRef.current) return
    try {
      if (!audioGraphRef.current) {
        const AudioCtx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!AudioCtx) return
        const ctx = new AudioCtx()
        const source = ctx.createMediaElementSource(video)
        const gain = ctx.createGain()
        source.connect(gain)
        gain.connect(ctx.destination)
        audioGraphRef.current = { ctx, source, gain }
      }
      const graph = audioGraphRef.current
      if (graph.ctx.state === 'suspended') void graph.ctx.resume()
      graph.gain.gain.value = nextGain
      graph.gain.channelCountMode = nextMono ? 'explicit' : 'max'
      graph.gain.channelCount = nextMono ? 1 : 2
    } catch {
      // Gracefully fall back to standard HTML5 media playback if Web Audio is unavailable.
    }
  }, [])

  useEffect(() => {
    applyAudioEnhancement(audioGain, monoAudio)
  }, [applyAudioEnhancement, audioGain, monoAudio])

  useEffect(() => {
    const splitDrag = splitDragRef.current
    const spaceHold = spaceHoldRef.current
    return () => {
      if (osdTimerRef.current) window.clearTimeout(osdTimerRef.current)
      if (hudIdleTimerRef.current) window.clearTimeout(hudIdleTimerRef.current)
      if (spaceHold.timer) window.clearTimeout(spaceHold.timer)
      if (splitDrag.frame !== null) window.cancelAnimationFrame(splitDrag.frame)
      if (audioGraphRef.current) {
        void audioGraphRef.current.ctx.close().catch(() => undefined)
        audioGraphRef.current = null
      }
    }
  }, [])

  const persistPlayback = useCallback((force = false, finished = false): void => {
    const video = videoRef.current
    const srcMatches = Boolean(video && video.getAttribute('src') === sessionUrl)
    let rawTime: number
    let videoDuration: number
    let rate: number
    if (video && srcMatches && Number.isFinite(video.currentTime)) {
      rawTime = video.currentTime
      videoDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0
      rate = video.playbackRate || playbackRateRef.current || 1
      liveSnapshotRef.current = {
        fileId: document.id,
        currentTime: rawTime,
        duration: videoDuration,
        playbackRate: rate
      }
    } else if (liveSnapshotRef.current.fileId === document.id) {
      rawTime = liveSnapshotRef.current.currentTime
      videoDuration = liveSnapshotRef.current.duration
      rate = liveSnapshotRef.current.playbackRate || playbackRateRef.current || 1
    } else {
      return
    }
    const now = Date.now()
    const nearEnd = finished || (
      videoDuration >= 20 && rawTime / videoDuration >= 0.97
    ) || (
      videoDuration > 4 && videoDuration - rawTime <= 2.5
    )
    const position = nearEnd ? 0 : rawTime
    const prev = lastSavedPlaybackRef.current
    if (!force && now - prev.at < 2_000 && Math.abs(position - prev.position) < 2 && rate === prev.rate) {
      return
    }
    lastSavedPlaybackRef.current = { position, rate, at: now }
    void window.liresearch.video.savePlaybackState({
      fileId: document.id,
      positionSeconds: position,
      playbackRate: rate
    })
  }, [document.id, sessionUrl])

  // Prevent macOS display sleep only while this video is actively playing.
  useEffect(() => {
    void window.liresearch.video?.setPlaying?.(playing)
    return () => {
      void window.liresearch.video?.setPlaying?.(false)
    }
  }, [playing])

  // Fetch hardware decoding capabilities once and sample playback quality lazily.
  useEffect(() => {
    let active = true
    void window.liresearch.video?.getCapabilities?.().then((result) => {
      if (active && result?.ok) setCapabilities(result.value)
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    const sampleQuality = (): void => {
      const video = videoRef.current
      if (!video || typeof video.getVideoPlaybackQuality !== 'function') return
      const q = video.getVideoPlaybackQuality()
      setPlaybackQuality({ dropped: q.droppedVideoFrames, total: q.totalVideoFrames })
    }
    if (!playing) {
      sampleQuality()
      return
    }
    const timer = window.setInterval(sampleQuality, 3_000)
    return () => window.clearInterval(timer)
  }, [playing])

  // Load naturally-sorted sibling playlist for this video's folder.
  useEffect(() => {
    let active = true
    setUpNextCountdown(null)
    setExternalTracks([])
    setSubtitleOffsetSeconds(0)
    void window.liresearch.video?.listPlaylist?.(document.id).then((result) => {
      if (active && result?.ok) setPlaylist(result.value)
    })
    return () => { active = false }
  }, [document.id])

  const previousSibling = playlist && playlist.currentIndex > 0
    ? playlist.items[playlist.currentIndex - 1] ?? null
    : null
  const nextSibling = playlist && playlist.currentIndex >= 0 && playlist.currentIndex < playlist.items.length - 1
    ? playlist.items[playlist.currentIndex + 1] ?? null
    : null

  const navigateToSibling = useCallback((siblingName: string, autoPlay = true): void => {
    setUpNextCountdown(null)
    persistPlayback(true)
    const rate = videoRef.current?.playbackRate || playbackRate
    void openSiblingVideo(document.id, siblingName, { autoPlay, playbackRate: rate })
  }, [document.id, openSiblingVideo, persistPlayback, playbackRate])

  // Up Next 5-second countdown timer.
  useEffect(() => {
    if (!upNextCountdown) return
    if (upNextCountdown.secondsLeft <= 0) {
      navigateToSibling(upNextCountdown.siblingName, true)
      return
    }
    const timer = window.setTimeout(() => {
      setUpNextCountdown((current) =>
        current ? { ...current, secondsLeft: current.secondsLeft - 1 } : null
      )
    }, 1_000)
    return () => window.clearTimeout(timer)
  }, [navigateToSibling, upNextCountdown])

  // Auto-hide the "Resumed at XX:XX" pill after 5.5 seconds.
  useEffect(() => {
    if (resumedBannerSeconds === null) return
    const timer = window.setTimeout(() => setResumedBannerSeconds(null), 5_500)
    return () => window.clearTimeout(timer)
  }, [resumedBannerSeconds])

  const handleLoadExternalSubtitle = useCallback(async (): Promise<void> => {
    const result = await window.liresearch.video?.pickSubtitle?.()
    if (!result) return
    if (!result.ok) {
      if (result.error.code !== 'CANCELLED') toast.error(result.error.message)
      return
    }
    setExternalTracks((current) => [...current, result.value])
    setSelectedTrackId(result.value.id)
    setSubtitlesEnabled(true)
    setSubtitleOffsetSeconds(0)
    toast.success(`Loaded ${result.value.label}`)
    showOsd('Subtitles loaded')
  }, [showOsd])

  const toggleAutoPlayNext = useCallback((nextValue?: boolean): void => {
    const next = nextValue ?? !videoAutoPlayNext
    void updateSettings({ videoAutoPlayNext: next })
    showOsd(next ? 'Auto-next on' : 'Auto-next off')
    if (!next) setUpNextCountdown(null)
  }, [showOsd, updateSettings, videoAutoPlayNext])

  const bookmarks = useMemo(() => notesState?.bookmarks ?? [], [notesState])

  const syncActiveIndicators = useCallback((seconds: number): void => {
    const match = bookmarks.find((bookmark) => {
      if (bookmark.endSeconds !== undefined && bookmark.endSeconds > bookmark.startSeconds) {
        return seconds >= bookmark.startSeconds && seconds <= bookmark.endSeconds
      }
      return Math.abs(seconds - bookmark.startSeconds) <= 1.5
    })
    const nextBookmarkId = match?.id ?? null
    setActiveBookmarkId((current) => (current === nextBookmarkId ? current : nextBookmarkId))

    if (activeCues.length > 0) {
      let nextCue = -1
      for (let index = 0; index < activeCues.length; index += 1) {
        const cue = activeCues[index]!
        if (seconds >= cue.startSeconds && seconds <= cue.endSeconds + 0.15) {
          nextCue = index
          break
        }
      }
      setActiveCueIndex((current) => (current === nextCue ? current : nextCue))
    }

    if (bookmarks.length === 0) {
      const whole = Math.max(0, Math.floor(seconds))
      setEmptyCtaSecond((current) => (current === whole ? current : whole))
    }
  }, [activeCues, bookmarks])

  const syncActiveIndicatorsRef = useRef(syncActiveIndicators)
  syncActiveIndicatorsRef.current = syncActiveIndicators
  const revealFullscreenHudRef = useRef(revealFullscreenHud)
  revealFullscreenHudRef.current = revealFullscreenHud

  const seekTo = useCallback((startSeconds: number, endSeconds?: number): void => {
    const video = videoRef.current
    const safeStart = Math.max(0, Number.isFinite(startSeconds) ? startSeconds : 0)
    const readyForCurrentVideo = Boolean(
      video && video.readyState >= 1 && loadedSessionUrlRef.current === sessionUrl
    )
    if (!video || !readyForCurrentVideo) {
      pendingSeekRef.current = { fileId: document.id, startSeconds: safeStart, endSeconds }
      return
    }
    const maxTime = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : safeStart
    const clamped = Math.min(safeStart, maxTime)
    video.currentTime = clamped
    liveSnapshotRef.current = {
      fileId: document.id,
      currentTime: clamped,
      duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0,
      playbackRate: video.playbackRate || playbackRateRef.current || 1
    }
    syncActiveIndicatorsRef.current(clamped)
    if (endSeconds !== undefined && endSeconds > clamped) {
      setLoopRange({
        startSeconds: clamped,
        endSeconds: Math.min(endSeconds, maxTime),
        label: formatVideoTimeRange(clamped, endSeconds)
      })
    } else {
      setLoopRange(null)
    }
  }, [document.id, sessionUrl])

  // Register VideoDocument runtime so Markdown #t= deep links can seek directly into it.
  useEffect(() => {
    return registerDocumentRuntime(document.id, {
      serialize: async () => new ArrayBuffer(0),
      seekTo,
      readOnly: () => true,
      cleanup: () => {
        persistPlayback(true)
      }
    })
  }, [document.id, persistPlayback, seekTo])

  // Load companion Markdown notes, bookmarks, and multi-track subtitles.
  useEffect(() => {
    let active = true
    setLoadingNotes(true)
    void window.liresearch.video.getNotes(document.id, preferredProjectId).then((result) => {
      if (!active) return
      setLoadingNotes(false)
      if (!result.ok) {
        toast.error(result.error.message)
        return
      }
      setNotesState(result.value)
    })
    return () => {
      active = false
    }
  }, [document.id, preferredProjectId, notesSyncVersion])

  // Reset per-video transient state on video switch (without unmounting VideoDocument or exiting fullscreen),
  // restore saved playback position (unfinished files only), and honor pending auto-next playback.
  useEffect(() => {
    let active = true
    const videoKey = `${document.id}:${sessionUrl}`
    const isSwitch = previousVideoKeyRef.current !== null && previousVideoKeyRef.current !== videoKey
    previousVideoKeyRef.current = videoKey

    if (isSwitch) {
      setPlaying(false)
      setDuration(0)
      setVideoDimensions({ width: 0, height: 0 })
      setVideoError(null)
      setNotesState(null)
      setLoadingNotes(true)
      setSelectedTrackId('')
      setExternalTracks([])
      setSubtitleOffsetSeconds(0)
      setUpNextCountdown(null)
      setPlaybackQuality(null)
      setLoopRange(null)
      setClipMark({ inSeconds: null, outSeconds: null })
      setZoom(1)
      setRotation(0)
      setPan({ x: 0, y: 0 })
      setActiveBookmarkId(null)
      setActiveCueIndex(-1)
      setEmptyCtaSecond(0)
      setFilterQuery('')
      setColorFilter('all')
      setComposer(null)
      setFullscreenQuickBookmark(null)
      loadedSessionUrlRef.current = null
      if (window.document.fullscreenElement) {
        revealFullscreenHudRef.current()
      }
    }

    lastSavedPlaybackRef.current = { position: 0, rate: 1, at: 0 }
    liveSnapshotRef.current = { fileId: document.id, currentTime: 0, duration: 0, playbackRate: 1 }
    if (pendingSeekRef.current && pendingSeekRef.current.fileId !== document.id) {
      pendingSeekRef.current = null
    }
    pendingAutoPlayRef.current = null

    const pendingAutoPlay = consumePendingVideoAutoPlay(document.id)
    setResumedBannerSeconds(null)

    if (pendingAutoPlay) {
      pendingAutoPlayRef.current = document.id
      if (pendingAutoPlay.playbackRate !== undefined) {
        setPlaybackRate(pendingAutoPlay.playbackRate)
        playbackRateRef.current = pendingAutoPlay.playbackRate
      }
    }

    const attemptAutoPlayIfReady = (): void => {
      const video = videoRef.current
      if (!video || pendingAutoPlayRef.current !== document.id) return
      if (loadedSessionUrlRef.current === sessionUrl && video.readyState >= 1) {
        pendingAutoPlayRef.current = null
        void video.play().catch(() => undefined)
      }
    }

    void window.liresearch.video.getPlaybackState(document.id).then((result) => {
      if (!active) return
      const saved = result.ok ? result.value : null
      const effectiveRate = saved?.playbackRate ?? pendingAutoPlay?.playbackRate ?? 1
      setPlaybackRate(effectiveRate)
      playbackRateRef.current = effectiveRate
      liveSnapshotRef.current.playbackRate = effectiveRate
      if (videoRef.current) videoRef.current.playbackRate = effectiveRate

      const hasExplicitSeek = pendingSeekRef.current?.fileId === document.id
      if (saved && !hasExplicitSeek && saved.positionSeconds > 1) {
        const readyForCurrentVideo = Boolean(
          videoRef.current && videoRef.current.readyState >= 1 && loadedSessionUrlRef.current === sessionUrl
        )
        if (readyForCurrentVideo && videoRef.current) {
          const maxDur = videoRef.current.duration || saved.positionSeconds
          const clamped = Math.min(saved.positionSeconds, maxDur)
          if (maxDur <= 0 || clamped / maxDur < 0.97) {
            videoRef.current.currentTime = clamped
            liveSnapshotRef.current.currentTime = clamped
            syncActiveIndicatorsRef.current(clamped)
            setResumedBannerSeconds(clamped)
          }
          pendingSeekRef.current = null
        } else {
          pendingSeekRef.current = { fileId: document.id, startSeconds: saved.positionSeconds }
          setResumedBannerSeconds(saved.positionSeconds)
        }
      }
      if (pendingAutoPlay) attemptAutoPlayIfReady()
    })
    return () => {
      active = false
      persistPlayback(true)
    }
  }, [consumePendingVideoAutoPlay, document.id, persistPlayback, sessionUrl])

  // Track fullscreen state cleanly.
  useEffect(() => {
    const onFullscreenChange = (): void => {
      const activeFs = Boolean(window.document.fullscreenElement)
      setFullscreen(activeFs)
      if (!activeFs) setFullscreenQuickBookmark(null)
    }
    window.document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => window.document.removeEventListener('fullscreenchange', onFullscreenChange)
  }, [])

  // Sync WebVTT subtitle track mode.
  useEffect(() => {
    const video = videoRef.current
    if (!video || !video.textTracks || video.textTracks.length === 0) return
    for (let index = 0; index < video.textTracks.length; index += 1) {
      const track = video.textTracks[index]
      if (track) track.mode = subtitlesEnabled ? 'showing' : 'hidden'
    }
  }, [subtitlesEnabled, subtitleBlobUrl])

  const togglePlay = useCallback((withOsd = false): void => {
    const video = videoRef.current
    if (!video) return
    if (video.paused || video.ended) {
      void video.play().catch(() => undefined)
      if (withOsd) showOsd('Play')
    } else {
      video.pause()
      if (withOsd) showOsd('Paused')
    }
  }, [showOsd])

  const skipBy = useCallback((deltaSeconds: number, withOsd = false): void => {
    const video = videoRef.current
    if (!video) return
    const maxTime = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Number.MAX_SAFE_INTEGER
    const next = Math.min(maxTime, Math.max(0, video.currentTime + deltaSeconds))
    video.currentTime = next
    syncActiveIndicators(next)
    if (withOsd) {
      if (Math.abs(deltaSeconds) < 0.2) {
        showOsd(deltaSeconds > 0 ? '+1 frame' : '-1 frame')
      } else {
        showOsd(`${deltaSeconds > 0 ? '+' : ''}${deltaSeconds}s`)
      }
    }
  }, [showOsd, syncActiveIndicators])

  const applyPlaybackRate = useCallback((nextRate: number, withOsd = false): void => {
    const clamped = Math.round(Math.min(4, Math.max(0.25, nextRate)) * 100) / 100
    setPlaybackRate(clamped)
    if (videoRef.current) videoRef.current.playbackRate = clamped
    persistPlayback(true)
    if (withOsd) showOsd(`${clamped}× speed`)
  }, [persistPlayback, showOsd])

  const adjustVolumeBy = useCallback((delta: number): void => {
    const video = videoRef.current
    if (!video) return
    const base = video.muted ? 0 : video.volume
    const next = Math.round(Math.min(1, Math.max(0, base + delta)) * 100) / 100
    video.volume = next
    video.muted = next === 0
    setVolume(next)
    setMuted(next === 0)
    showOsd(next === 0 ? 'Muted' : `Volume ${Math.round(next * 100)}%`)
  }, [showOsd])

  const toggleMute = useCallback((withOsd = false): void => {
    const video = videoRef.current
    if (!video) return
    const nextMuted = !video.muted
    video.muted = nextMuted
    setMuted(nextMuted)
    if (withOsd) showOsd(nextMuted ? 'Muted' : `Volume ${Math.round((video.volume || 1) * 100)}%`)
  }, [showOsd])

  const toggleFullscreen = useCallback((): void => {
    const host = fullscreenRef.current
    if (!host) return
    if (window.document.fullscreenElement) {
      void window.document.exitFullscreen().catch(() => undefined)
    } else {
      void host.requestFullscreen?.().catch(() => undefined)
    }
  }, [])

  const togglePictureInPicture = useCallback((): void => {
    const video = videoRef.current
    if (!video || !window.document.pictureInPictureEnabled) return
    if (window.document.pictureInPictureElement === video) {
      void window.document.exitPictureInPicture().catch(() => undefined)
    } else {
      void video.requestPictureInPicture?.().catch(() => undefined)
    }
  }, [])

  const copyTextToClipboard = useCallback((text: string, successLabel: string): void => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(
        () => {
          toast.success(successLabel)
          showOsd(successLabel)
        },
        () => toast.error('Could not copy to clipboard.')
      )
    } else {
      toast.info(successLabel)
    }
  }, [showOsd])

  const copyTimestampLink = useCallback((startSeconds: number, endSeconds?: number, label?: string): void => {
    const linkTarget = notesState?.videoLinkPath ?? document.name
    const markdownLink = buildVideoTimestampMarkdownLink(linkTarget, startSeconds, endSeconds, label)
    copyTextToClipboard(markdownLink, `Copied link ${formatVideoTimeRange(startSeconds, endSeconds)}`)
  }, [copyTextToClipboard, document.name, notesState?.videoLinkPath])

  const openNewBookmarkComposer = useCallback((prefill?: {
    startSeconds?: number
    endSeconds?: number
    title?: string
    body?: string
    color?: VideoBookmarkColor
  }): void => {
    const video = videoRef.current
    const time = prefill?.startSeconds ?? (video ? video.currentTime : 0)
    if (autoPauseOnBookmark && video && !video.paused) {
      video.pause()
    }
    if (window.document.fullscreenElement) {
      setFullscreenQuickBookmark({ timeSeconds: time, title: prefill?.title ?? '' })
      requestAnimationFrame(() => fullscreenQuickTitleRef.current?.focus())
      return
    }
    setDrawerOpen(true)
    setDrawerTab('bookmarks')
    if (layoutMode === 'tabbed') setCompactActiveView('notes')
    const startSec = prefill?.startSeconds ?? clipMark.inSeconds ?? time
    const endSec = prefill?.endSeconds ?? (
      clipMark.inSeconds !== null && clipMark.outSeconds !== null && clipMark.outSeconds > clipMark.inSeconds
        ? clipMark.outSeconds
        : undefined
    )
    setComposer({
      startInput: formatVideoTimestamp(startSec),
      endInput: endSec !== undefined ? formatVideoTimestamp(endSec) : '',
      title: prefill?.title ?? '',
      body: prefill?.body ?? '',
      color: prefill?.color ?? 'default',
      preview: false
    })
    requestAnimationFrame(() => titleInputRef.current?.focus())
  }, [autoPauseOnBookmark, clipMark.inSeconds, clipMark.outSeconds, layoutMode])

  const openEditBookmarkComposer = useCallback((bookmark: VideoBookmark): void => {
    setDrawerOpen(true)
    setDrawerTab('bookmarks')
    if (layoutMode === 'tabbed') setCompactActiveView('notes')
    setComposer({
      editingId: bookmark.id,
      startInput: formatVideoTimestamp(bookmark.startSeconds),
      endInput: bookmark.endSeconds !== undefined ? formatVideoTimestamp(bookmark.endSeconds) : '',
      title: bookmark.title,
      body: bookmark.body,
      color: bookmark.color,
      preview: false
    })
    requestAnimationFrame(() => titleInputRef.current?.focus())
  }, [layoutMode])

  const saveBookmarkDirect = useCallback(async (payload: {
    id?: string
    startSeconds: number
    endSeconds?: number
    title: string
    body: string
    color: VideoBookmarkColor
  }, silentSuccess = false): Promise<boolean> => {
    setSavingBookmark(true)
    try {
      const videoDuration = videoRef.current && Number.isFinite(videoRef.current.duration) && videoRef.current.duration > 0
        ? videoRef.current.duration
        : undefined
      const result = await window.liresearch.video.saveBookmark({
        fileId: document.id,
        preferredProjectId,
        videoDuration,
        bookmark: payload
      })
      if (!result.ok) {
        toast.error(result.error.message, result.error.details ? { description: result.error.details } : undefined)
        return false
      }
      const wasFirstCreate = !notesState?.exists && result.value.exists
      setNotesState(result.value)
      if (!silentSuccess) {
        if (wasFirstCreate) {
          const shortName = compactNoteLocationLabel(result.value.noteDisplayPath)
          toast.success('Created video notes file', {
            description: shortName,
            action: {
              label: 'Open',
              onClick: () => void openVideoNotes(document.id, preferredProjectId)
            }
          })
        } else {
          toast.success(payload.id ? 'Bookmark updated.' : 'Bookmark saved.')
        }
      }
      return true
    } finally {
      setSavingBookmark(false)
    }
  }, [document.id, notesState?.exists, openVideoNotes, preferredProjectId])

  const handleSaveBookmark = useCallback(async (): Promise<void> => {
    if (!composer || savingBookmark) return
    const startSeconds = parseVideoTimestampInput(composer.startInput)
    if (startSeconds === null) {
      toast.error('Enter a valid start time such as 04:12 or 1:02:30.')
      return
    }
    let endSeconds: number | undefined
    if (composer.endInput.trim()) {
      const parsedEnd = parseVideoTimestampInput(composer.endInput)
      if (parsedEnd === null || parsedEnd <= startSeconds) {
        toast.error('End time must be a valid timestamp after the start time.')
        return
      }
      endSeconds = parsedEnd
    }

    const saved = await saveBookmarkDirect({
      ...(composer.editingId ? { id: composer.editingId } : {}),
      startSeconds,
      ...(endSeconds !== undefined ? { endSeconds } : {}),
      title: composer.title.trim(),
      body: composer.body,
      color: composer.color
    })
    if (saved) {
      setComposer(null)
      setClipMark({ inSeconds: null, outSeconds: null })
    }
  }, [composer, saveBookmarkDirect, savingBookmark])

  const handleSaveFullscreenQuickBookmark = useCallback(async (): Promise<void> => {
    if (!fullscreenQuickBookmark || savingBookmark) return
    const saved = await saveBookmarkDirect({
      startSeconds: fullscreenQuickBookmark.timeSeconds,
      title: fullscreenQuickBookmark.title.trim(),
      body: '',
      color: 'default'
    }, true)
    if (saved) {
      showOsd(`Bookmarked ${formatVideoTimestamp(fullscreenQuickBookmark.timeSeconds)}`)
      setFullscreenQuickBookmark(null)
    }
  }, [fullscreenQuickBookmark, saveBookmarkDirect, savingBookmark, showOsd])

  const handleMoveBookmark = useCallback((bookmark: VideoBookmark, nextStartSeconds: number): void => {
    const roundedStart = Math.round(Math.max(0, nextStartSeconds) * 10) / 10
    const span = bookmark.endSeconds !== undefined && bookmark.endSeconds > bookmark.startSeconds
      ? bookmark.endSeconds - bookmark.startSeconds
      : undefined
    const nextEnd = span !== undefined ? Math.round((roundedStart + span) * 10) / 10 : undefined
    void saveBookmarkDirect({
      id: bookmark.id,
      startSeconds: roundedStart,
      ...(nextEnd !== undefined ? { endSeconds: nextEnd } : {}),
      title: bookmark.title,
      body: bookmark.body,
      color: bookmark.color
    }, true).then((ok) => {
      if (ok) showOsd(`Moved to ${formatVideoTimestamp(roundedStart)}`)
    })
  }, [saveBookmarkDirect, showOsd])

  const handleDeleteBookmark = useCallback(async (bookmarkId: string): Promise<void> => {
    const result = await window.liresearch.video.deleteBookmark({
      fileId: document.id,
      preferredProjectId,
      bookmarkId
    })
    if (!result.ok) {
      toast.error(result.error.message)
      return
    }
    setNotesState(result.value)
    if (composer?.editingId === bookmarkId) setComposer(null)
    toast.success('Bookmark removed.')
  }, [composer?.editingId, document.id, preferredProjectId])

  const handleCaptureFrame = useCallback(async (): Promise<void> => {
    const video = videoRef.current
    if (!video || !composer || capturingFrame) return
    if (video.videoWidth === 0 || video.videoHeight === 0) {
      toast.error('Wait for a video frame to load before capturing.')
      return
    }
    setCapturingFrame(true)
    try {
      const maxWidth = 1440
      const scale = video.videoWidth > maxWidth ? maxWidth / video.videoWidth : 1
      const width = Math.max(1, Math.round(video.videoWidth * scale))
      const height = Math.max(1, Math.round(video.videoHeight * scale))
      const canvas = window.document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) {
        toast.error('Could not initialize frame capture.')
        return
      }
      context.drawImage(video, 0, 0, width, height)
      const dataUrl = canvas.toDataURL('image/png')
      const result = await window.liresearch.video.captureFrame({
        fileId: document.id,
        preferredProjectId,
        timestampSeconds: video.currentTime,
        pngBase64: dataUrl
      })
      if (!result.ok) {
        toast.error(result.error.message)
        return
      }
      setComposer((current) => {
        if (!current) return null
        const separator = current.body.trim().length > 0 ? '\n\n' : ''
        return {
          ...current,
          body: `${current.body.trimEnd()}${separator}${result.value.markdownSnippet}\n`
        }
      })
      toast.success(`Captured frame at ${formatVideoTimestamp(video.currentTime)}`)
      requestAnimationFrame(() => bodyTextareaRef.current?.focus())
    } finally {
      setCapturingFrame(false)
    }
  }, [capturingFrame, composer, document.id, preferredProjectId])

  const jumpToAdjacentBookmark = useCallback((direction: -1 | 1): void => {
    if (bookmarks.length === 0) return
    const now = videoRef.current?.currentTime ?? 0
    const sorted = [...bookmarks].sort((left, right) => left.startSeconds - right.startSeconds)
    const target = direction === 1
      ? sorted.find((bookmark) => bookmark.startSeconds > now + 0.6) ?? sorted[0]
      : [...sorted].reverse().find((bookmark) => bookmark.startSeconds < now - 1.2) ?? sorted[sorted.length - 1]
    if (!target) return
    seekTo(target.startSeconds, target.endSeconds)
    showOsd(target.title ? `${formatVideoTimestamp(target.startSeconds)} · ${target.title}` : formatVideoTimestamp(target.startSeconds))
  }, [bookmarks, seekTo, showOsd])

  const handleExportChapters = useCallback((format: 'youtube' | 'vtt' | 'csv'): void => {
    if (bookmarks.length === 0) return
    if (format === 'youtube') {
      copyTextToClipboard(formatChaptersAsYouTube(bookmarks), 'Copied YouTube chapter list')
    } else if (format === 'vtt') {
      copyTextToClipboard(formatChaptersAsWebVtt(bookmarks, duration), 'Copied WebVTT chapters')
    } else {
      copyTextToClipboard(formatBookmarksAsCsv(bookmarks), 'Copied bookmarks CSV')
    }
  }, [bookmarks, copyTextToClipboard, duration])

  const handleQuoteCue = useCallback((cue: SubtitleCue): void => {
    openNewBookmarkComposer({
      startSeconds: cue.startSeconds,
      endSeconds: cue.endSeconds > cue.startSeconds ? cue.endSeconds : undefined,
      color: 'amber',
      body: `> ${cue.text}\n`
    })
  }, [openNewBookmarkComposer])

  // Global keyboard shortcuts — ZERO dependency on currentTime, so zero listener churn!
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || window.document.querySelector('[data-preview-expanded]')) return
      const key = event.key.toLowerCase()

      // ⌘B / Ctrl+B: bookmark at current time even from inputs
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && key === 'b') {
        event.preventDefault()
        openNewBookmarkComposer()
        return
      }
      // ⌘⇧C / Ctrl+Shift+C: copy Markdown #t= deep link
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && key === 'c' && !isEditableTarget(event.target)) {
        event.preventDefault()
        const t = videoRef.current?.currentTime ?? 0
        copyTimestampLink(t)
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (isEditableTarget(event.target)) return

      // Shift+P / Shift+N: jump to previous / next video in the same folder
      if (event.shiftKey && key === 'p' && previousSibling) {
        event.preventDefault()
        navigateToSibling(previousSibling.name, true)
        return
      }
      if (event.shiftKey && key === 'n' && nextSibling) {
        event.preventDefault()
        navigateToSibling(nextSibling.name, true)
        return
      }
      if (key === 'escape' && upNextCountdown) {
        event.preventDefault()
        setUpNextCountdown(null)
        showOsd('Auto-next cancelled')
        return
      }

      // Shift+ArrowLeft / Shift+ArrowRight: jump prev/next bookmark
      if (event.shiftKey && key === 'arrowleft') {
        event.preventDefault()
        jumpToAdjacentBookmark(-1)
        return
      }
      if (event.shiftKey && key === 'arrowright') {
        event.preventDefault()
        jumpToAdjacentBookmark(1)
        return
      }

      if (key === ' ') {
        event.preventDefault()
        if (event.repeat) return
        const video = videoRef.current
        if (video && !video.paused && !video.ended) {
          const hold = spaceHoldRef.current
          if (hold.timer) window.clearTimeout(hold.timer)
          hold.boosted = false
          hold.previousRate = video.playbackRate || 1
          hold.timer = window.setTimeout(() => {
            hold.timer = undefined
            if (videoRef.current && !videoRef.current.paused) {
              hold.boosted = true
              videoRef.current.playbackRate = Math.max(2, hold.previousRate)
              showOsd('2× Fast forward', 0)
            }
          }, 260)
        } else {
          togglePlay(true)
        }
      } else if (key === 'k') {
        event.preventDefault()
        togglePlay(true)
      } else if (key === 'j' || key === 'arrowleft') {
        event.preventDefault()
        skipBy(-5, true)
      } else if (key === 'l' || key === 'arrowright') {
        event.preventDefault()
        skipBy(5, true)
      } else if (key === 'arrowup') {
        event.preventDefault()
        adjustVolumeBy(0.05)
      } else if (key === 'arrowdown') {
        event.preventDefault()
        adjustVolumeBy(-0.05)
      } else if (key === ',' && videoRef.current?.paused) {
        event.preventDefault()
        skipBy(-FRAME_STEP_SECONDS, true)
      } else if (key === '.' && videoRef.current?.paused) {
        event.preventDefault()
        skipBy(FRAME_STEP_SECONDS, true)
      } else if (/^[0-9]$/.test(key) && duration > 0) {
        event.preventDefault()
        const pct = Number(key) / 10
        const target = pct * duration
        seekTo(target)
        showOsd(`${key}0% · ${formatVideoTimestamp(target)}`)
      } else if (key === 'i') {
        event.preventDefault()
        const t = videoRef.current?.currentTime ?? 0
        setClipMark((current) => ({
          inSeconds: t,
          outSeconds: current.outSeconds !== null && current.outSeconds > t ? current.outSeconds : null
        }))
        showOsd(`In ${formatVideoTimestamp(t)}`)
      } else if (key === 'o') {
        event.preventDefault()
        const t = videoRef.current?.currentTime ?? 0
        setClipMark((current) => {
          const nextIn = current.inSeconds !== null && t > current.inSeconds ? current.inSeconds : Math.max(0, t - 5)
          return { inSeconds: nextIn, outSeconds: t }
        })
        showOsd(`Out ${formatVideoTimestamp(t)}`)
      } else if (key === 'a') {
        event.preventDefault()
        if (loopRange) {
          setLoopRange(null)
          showOsd('Loop off')
        } else if (clipMark.inSeconds !== null && clipMark.outSeconds !== null && clipMark.outSeconds > clipMark.inSeconds) {
          seekTo(clipMark.inSeconds, clipMark.outSeconds)
          showOsd(`Loop ${formatVideoTimeRange(clipMark.inSeconds, clipMark.outSeconds)}`)
        } else {
          const activeBm = bookmarks.find((bm) => bm.id === activeBookmarkId && bm.endSeconds && bm.endSeconds > bm.startSeconds)
          if (activeBm?.endSeconds) {
            seekTo(activeBm.startSeconds, activeBm.endSeconds)
            showOsd(`Loop ${formatVideoTimeRange(activeBm.startSeconds, activeBm.endSeconds)}`)
          }
        }
      } else if (key === 'c' && subtitleTracks.length > 0) {
        event.preventDefault()
        setSubtitlesEnabled((value) => {
          const next = !value
          showOsd(next ? 'Subtitles on' : 'Subtitles off')
          return next
        })
      } else if (key === 'm') {
        event.preventDefault()
        toggleMute(true)
      } else if (key === 'f') {
        event.preventDefault()
        toggleFullscreen()
      } else if (key === 'p') {
        event.preventDefault()
        togglePictureInPicture()
      } else if (key === 'b') {
        event.preventDefault()
        openNewBookmarkComposer()
      } else if (key === '[') {
        event.preventDefault()
        const idx = PLAYBACK_RATES.findIndex((rate) => rate >= playbackRate)
        const prev = PLAYBACK_RATES[Math.max(0, (idx === -1 ? PLAYBACK_RATES.length - 1 : idx) - 1)] ?? 0.25
        applyPlaybackRate(prev, true)
      } else if (key === ']') {
        event.preventDefault()
        const idx = PLAYBACK_RATES.findIndex((rate) => rate > playbackRate)
        const next = PLAYBACK_RATES[idx === -1 ? PLAYBACK_RATES.length - 1 : idx] ?? 3
        applyPlaybackRate(next, true)
      }
    }

    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.key !== ' ') return
      const hold = spaceHoldRef.current
      if (hold.timer) {
        window.clearTimeout(hold.timer)
        hold.timer = undefined
        togglePlay(true)
      } else if (hold.boosted) {
        hold.boosted = false
        if (videoRef.current) videoRef.current.playbackRate = hold.previousRate
        setOsd(null)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [
    activeBookmarkId,
    adjustVolumeBy,
    applyPlaybackRate,
    bookmarks,
    clipMark.inSeconds,
    clipMark.outSeconds,
    copyTimestampLink,
    duration,
    jumpToAdjacentBookmark,
    loopRange,
    navigateToSibling,
    nextSibling,
    openNewBookmarkComposer,
    playbackRate,
    previousSibling,
    seekTo,
    showOsd,
    skipBy,
    subtitleTracks.length,
    toggleFullscreen,
    toggleMute,
    togglePictureInPicture,
    togglePlay,
    upNextCountdown
  ])

  const filteredBookmarks = useMemo(() => {
    const query = filterQuery.trim().toLowerCase()
    return bookmarks.filter((bookmark) => {
      if (colorFilter !== 'all' && bookmark.color !== colorFilter) return false
      if (!query) return true
      return (
        bookmark.title.toLowerCase().includes(query) ||
        bookmark.body.toLowerCase().includes(query) ||
        formatVideoTimeRange(bookmark.startSeconds, bookmark.endSeconds).includes(query)
      )
    })
  }, [bookmarks, colorFilter, filterQuery])

  // Split handle rAF-coalesced drag resizing (keeps <video> mounted in invariant Slot 1).
  const handleSplitPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || !splitContainerRef.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    splitDragRef.current.pointerId = event.pointerId
  }

  const handleSplitPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = splitDragRef.current
    const host = splitContainerRef.current
    if (drag.pointerId !== event.pointerId || !host) return
    const rect = host.getBoundingClientRect()
    const rawRatio = layoutMode === 'vertical'
      ? ((rect.bottom - event.clientY) / Math.max(1, rect.height)) * 100
      : ((rect.right - event.clientX) / Math.max(1, rect.width)) * 100
    const clamped = Math.round(Math.min(54, Math.max(24, rawRatio)) * 10) / 10
    drag.pendingRatio = clamped
    if (drag.frame === null) {
      drag.frame = window.requestAnimationFrame(() => {
        drag.frame = null
        if (drag.pendingRatio === null) return
        setDrawerRatio(drag.pendingRatio)
        drag.pendingRatio = null
      })
    }
  }

  const handleSplitPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = splitDragRef.current
    if (drag.pointerId !== event.pointerId) return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    drag.pointerId = -1
    if (drag.frame !== null) {
      window.cancelAnimationFrame(drag.frame)
      drag.frame = null
    }
    if (drag.pendingRatio !== null) {
      setDrawerRatio(drag.pendingRatio)
      drag.pendingRatio = null
    }
  }

  // Stage pan pointer handlers when zoomed > 1x.
  const handleStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (zoom <= 1 || event.button !== 0) return
    const target = event.target as HTMLElement
    if (target.closest('button, input, form')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    panDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: pan.x,
      originY: pan.y,
      moved: false
    }
  }

  const handleStagePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (fullscreen) revealFullscreenHud()
    const drag = panDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved && Math.hypot(dx, dy) > 4) drag.moved = true
    if (drag.moved) {
      setPan({ x: drag.originX + dx, y: drag.originY + dy })
    }
  }

  const handleStagePointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = panDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (drag.moved) suppressNextStageClickRef.current = true
    panDragRef.current = null
  }

  const handleComposerKeyDown = (event: ReactKeyboardEvent): void => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault()
      void handleSaveBookmark()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setComposer(null)
    }
  }

  const handleOpenExternal = useCallback((target: string): void => {
    void window.liresearch.system.openExternal(target)
  }, [])

  const markdownContextDocId = notesState?.noteFileId ?? document.id
  const handleOpenRelative = useCallback((target: string): void => {
    void openRelativeDocument(markdownContextDocId, target)
  }, [markdownContextDocId, openRelativeDocument])

  const handleToggleLoop = useCallback((bookmark: VideoBookmark, isLooping: boolean): void => {
    if (isLooping) setLoopRange(null)
    else seekTo(bookmark.startSeconds, bookmark.endSeconds)
  }, [seekTo])

  const handleCopyBookmarkLink = useCallback((bookmark: VideoBookmark): void => {
    copyTimestampLink(bookmark.startSeconds, bookmark.endSeconds)
  }, [copyTimestampLink])

  const handleRangeSelect = useCallback((startSeconds: number, endSeconds: number): void => {
    setClipMark({ inSeconds: startSeconds, outSeconds: endSeconds })
    openNewBookmarkComposer({ startSeconds, endSeconds })
  }, [openNewBookmarkComposer])

  const handleScrubStateChange = useCallback((scrubbing: boolean): void => {
    scrubbingRef.current = scrubbing
    if (fullscreen) revealFullscreenHud()
  }, [fullscreen, revealFullscreenHud])

  const handleOpenNotesInTab = useCallback(async (withPip = false): Promise<void> => {
    if (withPip && videoRef.current && !videoRef.current.paused && window.document.pictureInPictureEnabled) {
      await videoRef.current.requestPictureInPicture?.().catch(() => undefined)
    }
    void openVideoNotes(document.id, preferredProjectId)
  }, [document.id, openVideoNotes, preferredProjectId])

  if (document.documentKind !== 'video') return <div />

  const showDrawerInline = drawerOpen && layoutMode !== 'tabbed'
  const showDrawerTabbed = layoutMode === 'tabbed' && compactActiveView === 'notes'
  const showPlayer = layoutMode !== 'tabbed' || compactActiveView === 'video'

  const drawerStyle: CSSProperties | undefined = showDrawerInline
    ? layoutMode === 'vertical'
      ? { height: `${drawerRatio}%`, flexShrink: 0 }
      : { width: `${drawerRatio}%`, minWidth: 276, maxWidth: '54%', flexShrink: 0 }
    : undefined

  const videoTransform = zoom !== 1 || rotation !== 0
    ? `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`
    : undefined

  const hasClipMark = clipMark.inSeconds !== null || clipMark.outSeconds !== null
  const transportIconBtn = cn(
    'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-[transform,background-color,color] duration-[140ms] ease-fluid-out active:scale-[.96]',
    fullscreen
      ? 'text-white/85 hover:bg-white/15 hover:text-white'
      : 'text-foreground-soft hover:bg-surface-hover hover:text-foreground'
  )

  return (
    <div
      ref={workspaceRef}
      className="grid h-full min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[40px_minmax(0,1fr)] bg-surface-elevated [container-type:inline-size]"
    >
      {/* Top toolbar */}
      <header className="flex min-w-0 items-center justify-between gap-2 border-b border-border bg-surface px-3 select-none">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Film size={14} className="shrink-0 text-accent" />
          <span className="min-w-0 truncate text-[12px] font-semibold text-foreground" title={document.name}>
            {document.name}
          </span>
          {notesState && (
            <span
              className="hidden max-w-[260px] shrink truncate rounded-full border border-border bg-surface-elevated px-2 py-0.5 text-[10px] text-foreground-muted @[720px]:inline-block"
              title={notesState.noteFullPath}
            >
              {compactNoteLocationLabel(notesState.noteDisplayPath)}
            </span>
          )}
        </div>

        {/* Compact 640x480 single-pane view switcher */}
        {layoutMode === 'tabbed' && (
          <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-border bg-surface-elevated p-0.5" role="tablist" aria-label="Video workspace view">
            <button
              type="button"
              role="tab"
              aria-selected={compactActiveView === 'video'}
              onClick={() => setCompactActiveView('video')}
              className={cn(
                'h-6 rounded px-2 text-[11px] font-medium transition-colors',
                compactActiveView === 'video'
                  ? 'bg-accent-soft text-accent'
                  : 'text-foreground-muted hover:text-foreground'
              )}
            >
              Video
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={compactActiveView === 'notes'}
              onClick={() => setCompactActiveView('notes')}
              className={cn(
                'inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium transition-colors',
                compactActiveView === 'notes'
                  ? 'bg-accent-soft text-accent'
                  : 'text-foreground-muted hover:text-foreground'
              )}
            >
              Notes
              <span className="font-mono text-[10px] tabular-nums">{bookmarks.length}</span>
            </button>
          </div>
        )}

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => openNewBookmarkComposer()}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-accent px-2.5 text-[11px] font-semibold text-accent-contrast transition-[transform,opacity] duration-[140ms] ease-fluid-out active:scale-[.97] hover:opacity-90"
            title="Bookmark current timestamp (B or ⌘B)"
          >
            <BookmarkPlus size={13} />
            <span className="hidden @[420px]:inline">Bookmark</span>
            <kbd className="hidden rounded bg-white/20 px-1 font-mono text-[10px] @[540px]:inline">B</kbd>
          </button>

          {notesState?.exists && (
            <button
              type="button"
              onClick={() => void handleOpenNotesInTab(false)}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface-elevated px-2.5 text-[11px] font-medium text-foreground-soft transition-[transform,background-color,color] duration-[140ms] ease-fluid-out active:scale-[.97] hover:bg-surface-hover hover:text-foreground"
              title="Open companion Markdown notes file in a tab"
            >
              <FileText size={13} />
              <span className="hidden @[560px]:inline">Open Notes</span>
            </button>
          )}

          {layoutMode !== 'tabbed' && (
            <button
              type="button"
              onClick={() => setDrawerOpen((value) => !value)}
              className={cn(
                'inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border px-2 text-[11px] font-medium transition-[transform,background-color,color] duration-[140ms] ease-fluid-out active:scale-[.97] hover:bg-surface-hover',
                drawerOpen ? 'bg-surface-elevated text-foreground' : 'bg-surface text-foreground-muted'
              )}
              aria-label={drawerOpen ? 'Hide bookmarks panel' : 'Show bookmarks panel'}
              title={drawerOpen ? 'Hide bookmarks panel' : 'Show bookmarks panel'}
            >
              {drawerOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
              <span className="font-mono text-[10px] tabular-nums">{bookmarks.length}</span>
            </button>
          )}
        </div>
      </header>

      {/* INVARIANT workspace container — Slot 1 (<video>) NEVER unmounts on drawer toggle or resize */}
      <div
        ref={splitContainerRef}
        className={cn(
          'relative flex min-h-0 min-w-0 overflow-hidden',
          layoutMode === 'vertical' ? 'flex-col' : 'flex-row'
        )}
      >
        {/* SLOT 1: Unified Fullscreen & Player Container */}
        <div
          ref={fullscreenRef}
          onPointerMove={fullscreen ? revealFullscreenHud : undefined}
          className={cn(
            'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#0b0b10] [container-type:inline-size]',
            !showPlayer && 'hidden'
          )}
        >
          {/* Fullscreen top glass HUD bar */}
          {fullscreen && (
            <div
              className={cn(
                'absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-3 bg-gradient-to-b from-black/80 via-black/45 to-transparent px-4 pt-3 pb-6 text-white transition-[opacity,transform] duration-[200ms] ease-fluid-out',
                hudVisible ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-2 opacity-0'
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Film size={15} className="shrink-0 text-accent" />
                <span className="truncate text-[13px] font-semibold">{document.name}</span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => openNewBookmarkComposer()}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md bg-accent px-2.5 text-[11px] font-semibold text-accent-contrast transition-[transform,opacity] duration-[140ms] active:scale-[.97] hover:opacity-90"
                >
                  <BookmarkPlus size={13} />
                  Quick Bookmark (B)
                </button>
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/10 text-white transition-colors hover:bg-white/20"
                  aria-label="Exit fullscreen"
                >
                  <Minimize size={14} />
                </button>
              </div>
            </div>
          )}

          {/* Video stage */}
          <div
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
            onPointerCancel={handleStagePointerUp}
            className={cn(
              'relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden bg-[#0b0b10]',
              zoom > 1 && 'cursor-grab active:cursor-grabbing'
            )}
          >
            {videoError ? (
              <div className="max-w-md rounded-xl border border-white/10 bg-[#15151d] p-6 text-center text-white">
                <AlertCircle className="mx-auto text-amber-400" size={24} />
                <strong className="mt-3 block text-[14px] font-semibold">
                  Could not play {document.name}
                </strong>
                <p className="mt-1.5 text-[12px] leading-relaxed text-white/70">
                  {videoError}
                </p>
                <button
                  type="button"
                  className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-md border border-white/15 bg-white/10 px-3 text-[12px] font-medium text-white transition-colors hover:bg-white/15"
                  onClick={() => void window.liresearch.files.revealTracked(document.id)}
                >
                  <FolderOpen size={14} />
                  Reveal in Finder
                </button>
              </div>
            ) : (
              <video
                ref={videoRef}
                src={sessionUrl}
                preload="metadata"
                playsInline
                data-subtitle-size={subtitleSize}
                style={videoTransform ? { transform: videoTransform } : undefined}
                className="h-full max-h-full w-full max-w-full cursor-pointer object-contain transition-transform duration-150 ease-fluid-out"
                onClick={() => {
                  if (suppressNextStageClickRef.current) {
                    suppressNextStageClickRef.current = false
                    return
                  }
                  togglePlay(true)
                }}
                onDoubleClick={toggleFullscreen}
                onLoadedMetadata={(event) => {
                  const video = event.currentTarget
                  loadedSessionUrlRef.current = sessionUrl
                  setVideoError(null)
                  const nextDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0
                  if (nextDuration > 0) setDuration(nextDuration)
                  if (video.videoWidth && video.videoHeight) {
                    setVideoDimensions({ width: video.videoWidth, height: video.videoHeight })
                  }
                  video.volume = volumeRef.current
                  video.muted = mutedRef.current
                  video.playbackRate = playbackRateRef.current
                  liveSnapshotRef.current = {
                    fileId: document.id,
                    currentTime: video.currentTime || 0,
                    duration: nextDuration,
                    playbackRate: playbackRateRef.current
                  }
                  if (pendingSeekRef.current && pendingSeekRef.current.fileId === document.id) {
                    const { startSeconds, endSeconds } = pendingSeekRef.current
                    pendingSeekRef.current = null
                    const clamped = Math.min(startSeconds, nextDuration || startSeconds)
                    if (endSeconds === undefined && nextDuration >= 20 && clamped / nextDuration >= 0.97) {
                      setResumedBannerSeconds(null)
                    } else {
                      video.currentTime = clamped
                      liveSnapshotRef.current.currentTime = clamped
                      syncActiveIndicatorsRef.current(clamped)
                      if (endSeconds !== undefined && endSeconds > clamped) {
                        setLoopRange({
                          startSeconds: clamped,
                          endSeconds: Math.min(endSeconds, nextDuration || endSeconds),
                          label: formatVideoTimeRange(clamped, endSeconds)
                        })
                      }
                    }
                  }
                  if (pendingAutoPlayRef.current === document.id) {
                    pendingAutoPlayRef.current = null
                    void video.play().catch(() => undefined)
                  }
                }}
                onCanPlay={(event) => {
                  const video = event.currentTarget
                  if (loadedSessionUrlRef.current === sessionUrl && pendingAutoPlayRef.current === document.id) {
                    pendingAutoPlayRef.current = null
                    void video.play().catch(() => undefined)
                  }
                }}
                onDurationChange={(event) => {
                  const d = event.currentTarget.duration
                  if (Number.isFinite(d) && d > 0) setDuration(d)
                }}
                onLoadedData={(event) => {
                  const video = event.currentTarget
                  loadedSessionUrlRef.current = sessionUrl
                  if (Number.isFinite(video.duration) && video.duration > 0) setDuration(video.duration)
                  if (video.videoWidth && video.videoHeight) {
                    setVideoDimensions({ width: video.videoWidth, height: video.videoHeight })
                  }
                }}
                onTimeUpdate={(event) => {
                  const video = event.currentTarget
                  if (duration === 0 && Number.isFinite(video.duration) && video.duration > 0) {
                    setDuration(video.duration)
                  }
                  if (loopRange && video.currentTime >= loopRange.endSeconds) {
                    video.currentTime = loopRange.startSeconds
                  }
                  syncActiveIndicators(video.currentTime)
                  persistPlayback(false)
                }}
                onPlay={() => {
                  setPlaying(true)
                  setUpNextCountdown(null)
                }}
                onPause={() => {
                  setPlaying(false)
                  persistPlayback(true)
                }}
                onEnded={() => {
                  setPlaying(false)
                  persistPlayback(true, true)
                  if (videoAutoPlayNext && nextSibling) {
                    setUpNextCountdown({ siblingName: nextSibling.name, secondsLeft: 5 })
                  }
                }}
                onVolumeChange={(event) => {
                  setVolume(event.currentTarget.volume)
                  setMuted(event.currentTarget.muted)
                }}
                onError={() => {
                  setVideoError(
                    'This video uses a codec or container track that macOS Chromium cannot decode natively (such as ProRes or AC-3). You can still reveal it in Finder and open it in QuickTime.'
                  )
                }}
              >
                {subtitleBlobUrl && (
                  <track
                    key={`${document.id}:${activeTrack?.id ?? 'sub'}`}
                    kind="subtitles"
                    label={activeTrack?.label ?? 'Subtitles'}
                    src={subtitleBlobUrl}
                    default={subtitlesEnabled}
                  />
                )}
              </video>
            )}

            {/* Fleeting OSD feedback badge */}
            {osd && (
              <div
                key={osd.id}
                role="status"
                aria-live="polite"
                className="pointer-events-none absolute top-4 left-1/2 z-30 -translate-x-1/2 rounded-full border border-white/15 bg-black/75 px-3.5 py-1 font-mono text-[12px] font-semibold text-white shadow-lg backdrop-blur-md"
              >
                {osd.text}
              </div>
            )}

            {/* Non-blocking "Resumed at XX:XX" pill with 1-click Start over */}
            {resumedBannerSeconds !== null && !upNextCountdown && (
              <div className="absolute bottom-4 left-4 z-30 flex items-center gap-2 rounded-full border border-white/15 bg-black/80 px-3 py-1.5 text-[11px] font-medium text-white shadow-lg backdrop-blur-md">
                <span className="tabular-nums">Resumed at {formatVideoTimestamp(resumedBannerSeconds)}</span>
                <button
                  type="button"
                  onClick={() => {
                    seekTo(0)
                    setResumedBannerSeconds(null)
                    showOsd('Restarted 00:00')
                  }}
                  className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold text-white transition-colors hover:bg-white/25"
                >
                  Start over
                </button>
                <button
                  type="button"
                  onClick={() => setResumedBannerSeconds(null)}
                  className="rounded-full p-0.5 text-white/70 hover:bg-white/15 hover:text-white"
                  aria-label="Dismiss resume notice"
                >
                  <X size={11} />
                </button>
              </div>
            )}

            {/* Interruptible Up Next 5-second countdown overlay (works in normal & fullscreen) */}
            {upNextCountdown && (
              <div
                role="status"
                aria-live="polite"
                className="absolute right-4 bottom-4 z-40 w-[min(calc(100%-32px),340px)] overflow-hidden rounded-xl border border-white/20 bg-[#14141b]/95 p-3.5 text-white shadow-2xl backdrop-blur-xl"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="block text-[10px] font-semibold tracking-wider text-accent uppercase">
                      Up next in {upNextCountdown.secondsLeft}s
                    </span>
                    <strong className="mt-0.5 block truncate text-[13px] font-semibold text-white" title={upNextCountdown.siblingName}>
                      {upNextCountdown.siblingName}
                    </strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUpNextCountdown(null)}
                    className="shrink-0 rounded p-1 text-white/65 hover:bg-white/10 hover:text-white"
                    aria-label="Cancel auto-play next"
                  >
                    <X size={13} />
                  </button>
                </div>
                <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full origin-left rounded-full bg-accent transition-transform duration-1000 ease-linear"
                    style={{ transform: `scaleX(${Math.max(0, upNextCountdown.secondsLeft) / 5})` }}
                  />
                </div>
                <div className="mt-3 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setUpNextCountdown(null)}
                    className="h-7 rounded-md border border-white/15 bg-white/10 px-2.5 text-[11px] font-medium text-white/85 transition-colors hover:bg-white/15 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateToSibling(upNextCountdown.siblingName, true)}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md bg-accent px-3 text-[11px] font-semibold text-accent-contrast transition-[transform,opacity] duration-[140ms] active:scale-[.97] hover:opacity-90"
                  >
                    <Play size={12} />
                    Play now
                  </button>
                </div>
              </div>
            )}

            {/* Active clip loop or In/Out badge */}
            <div className="absolute top-3 right-3 z-20 flex flex-wrap items-center justify-end gap-1.5">
              {loopRange && (
                <div className="flex items-center gap-1.5 rounded-full border border-white/15 bg-black/75 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-md">
                  <Repeat size={12} className="text-amber-300" />
                  <span className="tabular-nums">Looping {loopRange.label}</span>
                  <button
                    type="button"
                    className="rounded-full p-0.5 text-white/75 hover:bg-white/15 hover:text-white"
                    onClick={() => setLoopRange(null)}
                    aria-label="Stop clip loop"
                  >
                    <X size={12} />
                  </button>
                </div>
              )}
              {hasClipMark && !loopRange && (
                <div className="flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-black/75 px-2.5 py-1 text-[11px] font-medium text-amber-200 backdrop-blur-md">
                  <Scissors size={12} />
                  <span className="font-mono tabular-nums">
                    {clipMark.inSeconds !== null ? formatVideoTimestamp(clipMark.inSeconds) : '—'}
                    {' – '}
                    {clipMark.outSeconds !== null ? formatVideoTimestamp(clipMark.outSeconds) : '…'}
                  </span>
                  {clipMark.inSeconds !== null && clipMark.outSeconds !== null && (
                    <button
                      type="button"
                      onClick={() => openNewBookmarkComposer({
                        startSeconds: clipMark.inSeconds!,
                        endSeconds: clipMark.outSeconds!
                      })}
                      className="rounded bg-amber-400/25 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-amber-400/40"
                    >
                      Save clip
                    </button>
                  )}
                  <button
                    type="button"
                    className="rounded-full p-0.5 text-white/70 hover:bg-white/15 hover:text-white"
                    onClick={() => setClipMark({ inSeconds: null, outSeconds: null })}
                    aria-label="Clear clip markers"
                  >
                    <X size={11} />
                  </button>
                </div>
              )}
            </div>

            {/* Fullscreen floating quick-bookmark bar */}
            {fullscreen && fullscreenQuickBookmark && (
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  void handleSaveFullscreenQuickBookmark()
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation()
                    setFullscreenQuickBookmark(null)
                  }
                }}
                className="absolute bottom-28 left-1/2 z-40 flex w-[min(92%,460px)] -translate-x-1/2 items-center gap-2 rounded-xl border border-white/20 bg-[#14141b]/95 p-2.5 text-white shadow-2xl backdrop-blur-xl"
              >
                <span className="shrink-0 rounded bg-accent/25 px-2 py-1 font-mono text-[11px] font-semibold text-accent tabular-nums">
                  {formatVideoTimestamp(fullscreenQuickBookmark.timeSeconds)}
                </span>
                <input
                  ref={fullscreenQuickTitleRef}
                  type="text"
                  size={1}
                  value={fullscreenQuickBookmark.title}
                  onChange={(event) => setFullscreenQuickBookmark({
                    ...fullscreenQuickBookmark,
                    title: event.target.value
                  })}
                  placeholder="Quick bookmark title… (Enter to save)"
                  className="h-7 min-w-0 flex-1 rounded-md border border-white/15 bg-white/10 px-2.5 text-[12px] text-white placeholder:text-white/55 outline-none focus:border-accent"
                />
                <button
                  type="submit"
                  disabled={savingBookmark}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-accent px-2.5 text-[11px] font-semibold text-accent-contrast hover:opacity-90"
                >
                  <Check size={12} />
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setFullscreenQuickBookmark(null)}
                  className="rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
                  aria-label="Cancel quick bookmark"
                >
                  <X size={13} />
                </button>
              </form>
            )}
          </div>

          {/* Precision transport & 60fps ref-driven bookmark timeline deck */}
          <div
            onPointerEnter={fullscreen ? () => {
              if (hudIdleTimerRef.current) window.clearTimeout(hudIdleTimerRef.current)
              setHudVisible(true)
            } : undefined}
            className={cn(
              'shrink-0 px-3 pt-2 pb-2.5 select-none',
              fullscreen
                ? cn(
                  'absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/90 via-black/65 to-transparent pt-8 text-white transition-[opacity,transform] duration-[200ms] ease-fluid-out',
                  hudVisible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-3 opacity-0'
                )
                : 'border-t border-border bg-surface'
            )}
          >
            <VideoTimeline
              videoRef={videoRef}
              sessionUrl={sessionUrl}
              duration={duration}
              playing={playing}
              fullscreen={fullscreen}
              bookmarks={bookmarks}
              activeBookmarkId={activeBookmarkId}
              clipMark={clipMark}
              timecodeRef={timecodeRef}
              onSeek={seekTo}
              onSkip={(delta) => skipBy(delta)}
              onCommitSeek={() => persistPlayback(true)}
              onRangeSelect={handleRangeSelect}
              onMoveBookmark={handleMoveBookmark}
              onScrubStateChange={handleScrubStateChange}
            />

            {/* Single-row container-responsive transport controls */}
            <div className="flex min-w-0 items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1">
                {playlist && playlist.items.length > 1 && (
                  <button
                    type="button"
                    disabled={!previousSibling}
                    onClick={() => previousSibling && navigateToSibling(previousSibling.name, true)}
                    className={cn(transportIconBtn, 'disabled:pointer-events-none disabled:opacity-35')}
                    aria-label="Previous video"
                    title={previousSibling ? `Previous: ${previousSibling.name} (Shift+P)` : 'First video in folder'}
                  >
                    <SkipBack size={14} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => togglePlay(false)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent text-accent-contrast transition-[transform,opacity] duration-[140ms] ease-fluid-out active:scale-[.96] hover:opacity-90"
                  aria-label={playing ? 'Pause' : 'Play'}
                  title={playing ? 'Pause (Space)' : 'Play (Space)'}
                >
                  {playing ? <Pause size={15} /> : <Play size={15} className="translate-x-[0.5px]" />}
                </button>
                {playlist && playlist.items.length > 1 && (
                  <button
                    type="button"
                    disabled={!nextSibling}
                    onClick={() => nextSibling && navigateToSibling(nextSibling.name, true)}
                    className={cn(transportIconBtn, 'disabled:pointer-events-none disabled:opacity-35')}
                    aria-label="Next video"
                    title={nextSibling ? `Next: ${nextSibling.name} (Shift+N)` : 'Last video in folder'}
                  >
                    <SkipForward size={14} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => skipBy(-5, true)}
                  className={transportIconBtn}
                  aria-label="Rewind 5 seconds"
                  title="Back 5s (J or ←)"
                >
                  <RotateCcw size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => skipBy(5, true)}
                  className={transportIconBtn}
                  aria-label="Forward 5 seconds"
                  title="Forward 5s (L or →)"
                >
                  <RotateCw size={14} />
                </button>
                <span
                  className={cn(
                    'ml-1 shrink-0 font-mono text-[11px] font-medium tabular-nums',
                    fullscreen ? 'text-white/90' : 'text-foreground-soft'
                  )}
                >
                  <span ref={timecodeRef}>00:00</span>
                  <span className={cn('mx-1', fullscreen ? 'text-white/50' : 'text-foreground-muted')}>/</span>
                  {formatVideoTimestamp(duration)}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {/* Speed selector */}
                <label className="sr-only" htmlFor={`video-speed-${document.id}`}>Playback speed</label>
                <select
                  id={`video-speed-${document.id}`}
                  value={playbackRate}
                  onChange={(event) => applyPlaybackRate(Number(event.target.value), true)}
                  className={cn(
                    'h-7 shrink-0 cursor-pointer rounded-md border px-1.5 font-mono text-[11px] font-medium outline-none focus:border-accent',
                    fullscreen
                      ? 'border-white/20 bg-white/10 text-white hover:border-white/40'
                      : 'border-border bg-surface-elevated text-foreground-soft hover:border-border-strong'
                  )}
                  title="Playback speed ([ / ])"
                >
                  {PLAYBACK_RATES.map((rate) => (
                    <option key={rate} value={rate} className="bg-surface-elevated text-foreground">
                      {rate}×
                    </option>
                  ))}
                </select>

                {/* Volume + container-responsive slider */}
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => toggleMute(true)}
                    className={transportIconBtn}
                    aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
                    title="Mute (M)"
                  >
                    {muted || volume === 0 ? <VolumeX size={14} /> : <Volume2 size={14} />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    aria-label="Volume"
                    onChange={(event) => {
                      const nextVol = Number(event.target.value)
                      setVolume(nextVol)
                      if (videoRef.current) {
                        videoRef.current.volume = nextVol
                        videoRef.current.muted = nextVol === 0
                      }
                      setMuted(nextVol === 0)
                    }}
                    className="hidden h-1 w-14 cursor-pointer accent-accent @[480px]:block"
                  />
                </div>

                {/* Auto-play next video in folder toggle */}
                <button
                  type="button"
                  onClick={() => toggleAutoPlayNext()}
                  aria-pressed={videoAutoPlayNext}
                  className={cn(
                    transportIconBtn,
                    videoAutoPlayNext && (fullscreen ? 'bg-white/20 text-white' : 'bg-accent-soft text-accent')
                  )}
                  aria-label={videoAutoPlayNext ? 'Disable continue to next file' : 'Enable continue to next file'}
                  title={videoAutoPlayNext ? 'Continue to next file: ON (click to turn off)' : 'Continue to next file: OFF (click to turn on)'}
                >
                  <ListVideo size={14} />
                </button>

                {/* Copy timestamp deep link */}
                <button
                  type="button"
                  onClick={() => copyTimestampLink(videoRef.current?.currentTime ?? 0)}
                  className={cn(transportIconBtn, 'hidden @[470px]:inline-flex')}
                  aria-label="Copy timestamp link"
                  title="Copy Markdown #t= link (⌘⇧C)"
                >
                  <Link2 size={14} />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (subtitleTracks.length === 0) {
                      void handleLoadExternalSubtitle()
                      return
                    }
                    setSubtitlesEnabled((value) => {
                      const next = !value
                      showOsd(next ? 'Subtitles on' : 'Subtitles off')
                      return next
                    })
                  }}
                  className={cn(
                    transportIconBtn,
                    subtitleTracks.length > 0 && subtitlesEnabled && (fullscreen ? 'bg-white/20 text-white' : 'bg-accent-soft text-accent')
                  )}
                  aria-label={subtitleTracks.length === 0 ? 'Load subtitles' : subtitlesEnabled ? 'Hide subtitles' : 'Show subtitles'}
                  title={subtitleTracks.length === 0 ? 'Load external .srt / .vtt subtitles' : `Subtitles: ${activeTrack?.label ?? 'WebVTT'} (C)`}
                >
                  <Subtitles size={14} />
                </button>

                <VideoStagePopovers
                  fullscreen={fullscreen}
                  audioGain={audioGain}
                  monoAudio={monoAudio}
                  zoom={zoom}
                  rotation={rotation}
                  videoDimensions={videoDimensions}
                  subtitleCount={subtitleTracks.length}
                  bookmarkCount={bookmarks.length}
                  capabilities={capabilities}
                  playbackQuality={playbackQuality}
                  onAudioGainChange={(gain) => {
                    setAudioGain(gain)
                    showOsd(`Audio ${Math.round(gain * 100)}%`)
                  }}
                  onMonoAudioChange={(mono) => {
                    setMonoAudio(mono)
                    showOsd(mono ? 'Mono audio on' : 'Stereo audio')
                  }}
                  onZoomChange={(nextZoom) => {
                    setZoom(nextZoom)
                    if (nextZoom === 1) setPan({ x: 0, y: 0 })
                    showOsd(`Zoom ${nextZoom}×`)
                  }}
                  onRotate={() => {
                    setRotation((current) => {
                      const next = (current + 90) % 360
                      showOsd(`Rotated ${next}°`)
                      return next
                    })
                  }}
                  onResetView={() => {
                    setZoom(1)
                    setRotation(0)
                    setPan({ x: 0, y: 0 })
                    showOsd('View reset')
                  }}
                  onLoadExternalSubtitle={() => void handleLoadExternalSubtitle()}
                  onExportChapters={handleExportChapters}
                />

                {typeof window.document.pictureInPictureEnabled === 'boolean' && window.document.pictureInPictureEnabled && (
                  <button
                    type="button"
                    onClick={togglePictureInPicture}
                    className={transportIconBtn}
                    aria-label="Picture in Picture"
                    title="Picture in Picture (P)"
                  >
                    <PictureInPicture2 size={14} />
                  </button>
                )}

                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className={transportIconBtn}
                  aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                  title="Fullscreen (F)"
                >
                  {fullscreen ? <Minimize size={14} /> : <Maximize size={14} />}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Drag-resize handle (does not disturb Slot 1 tree position) */}
        {showDrawerInline && (
          <div
            role="separator"
            aria-label="Resize bookmarks drawer"
            aria-orientation={layoutMode === 'vertical' ? 'horizontal' : 'vertical'}
            onPointerDown={handleSplitPointerDown}
            onPointerMove={handleSplitPointerMove}
            onPointerUp={handleSplitPointerUp}
            onPointerCancel={handleSplitPointerUp}
            className={cn(
              'relative z-10 shrink-0 bg-border transition-colors hover:bg-accent active:bg-accent',
              layoutMode === 'vertical'
                ? 'h-px w-full cursor-row-resize after:absolute after:inset-x-0 after:-top-[3px] after:h-[7px] after:content-[""]'
                : 'h-full w-px cursor-col-resize after:absolute after:inset-y-0 after:-left-[3px] after:w-[7px] after:content-[""]'
            )}
          />
        )}

        {/* SLOT 2: Bookmarks, Transcript & Full Note Drawer (strict grid-cols-[minmax(0,1fr)] prevents clipping!) */}
        {(showDrawerInline || showDrawerTabbed) && (
          <aside
            aria-label="Video bookmarks and notes"
            style={drawerStyle}
            className={cn(
              'grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-surface [container-type:inline-size]',
              showDrawerTabbed && 'flex-1',
              layoutMode === 'vertical' && 'border-t border-border',
              layoutMode === 'horizontal' && 'border-l border-border'
            )}
          >
            {/* Drawer header + tabs */}
            <div className="min-w-0 border-b border-border px-3 py-2">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="Video notes panel">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={drawerTab === 'bookmarks'}
                    onClick={() => setDrawerTab('bookmarks')}
                    className={cn(
                      'inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition-colors',
                      drawerTab === 'bookmarks'
                        ? 'bg-accent-soft text-accent'
                        : 'text-foreground-muted hover:bg-surface-hover hover:text-foreground'
                    )}
                  >
                    <Bookmark size={12} />
                    <span>Bookmarks</span>
                    <span className="font-mono text-[10px] tabular-nums">{bookmarks.length}</span>
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={drawerTab === 'transcript'}
                    onClick={() => setDrawerTab('transcript')}
                    className={cn(
                      'inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition-colors',
                      drawerTab === 'transcript'
                        ? 'bg-accent-soft text-accent'
                        : 'text-foreground-muted hover:bg-surface-hover hover:text-foreground'
                    )}
                  >
                    <Subtitles size={12} />
                    <span>Transcript</span>
                  </button>

                  {playlist && playlist.items.length > 1 && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={drawerTab === 'queue'}
                      onClick={() => setDrawerTab('queue')}
                      className={cn(
                        'inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition-colors',
                        drawerTab === 'queue'
                          ? 'bg-accent-soft text-accent'
                          : 'text-foreground-muted hover:bg-surface-hover hover:text-foreground'
                      )}
                    >
                      <ListVideo size={12} />
                      <span>Queue</span>
                      <span className="font-mono text-[10px] tabular-nums">{playlist.items.length}</span>
                    </button>
                  )}

                  {notesState?.exists && notesState.noteMarkdown && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={drawerTab === 'note'}
                      onClick={() => setDrawerTab('note')}
                      className={cn(
                        'inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition-colors',
                        drawerTab === 'note'
                          ? 'bg-accent-soft text-accent'
                          : 'text-foreground-muted hover:bg-surface-hover hover:text-foreground'
                      )}
                    >
                      <FileText size={12} />
                      <span>Note</span>
                    </button>
                  )}
                </div>

                {drawerTab === 'bookmarks' && (
                  <label
                    className="hidden shrink-0 cursor-pointer items-center gap-1 text-[11px] text-foreground-muted @[380px]:flex"
                    title="Automatically pause playback when creating a bookmark"
                  >
                    <input
                      type="checkbox"
                      checked={autoPauseOnBookmark}
                      onChange={(event) => setAutoPauseOnBookmark(event.target.checked)}
                      className="accent-accent"
                    />
                    <span>Auto-pause</span>
                  </label>
                )}
              </div>

              {notesState && (
                <div className="mt-1.5 flex min-w-0 items-center justify-between gap-2 text-[11px] text-foreground-muted">
                  <span className="min-w-0 flex-1 truncate" title={notesState.noteFullPath}>
                    {notesState.noteDisplayPath}
                    {!notesState.exists && ' (created on first bookmark)'}
                  </span>
                  {notesState.exists && (
                    <button
                      type="button"
                      onClick={() => void handleOpenNotesInTab(true)}
                      className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-accent transition-colors hover:bg-accent-soft"
                      title="Open companion Markdown file in a tab (keeps playing in PiP if playing)"
                    >
                      <FileText size={12} />
                      Open .md
                      <ExternalLink size={10} />
                    </button>
                  )}
                </div>
              )}

              {/* Search + Category filter pills (Bookmarks tab) */}
              {drawerTab === 'bookmarks' && bookmarks.length > 0 && (
                <>
                  <div className="relative mt-2">
                    <Search size={12} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-foreground-muted" />
                    <input
                      type="search"
                      size={1}
                      value={filterQuery}
                      onChange={(event) => setFilterQuery(event.target.value)}
                      placeholder="Filter bookmarks…"
                      aria-label="Filter bookmarks"
                      className="h-7 w-full min-w-0 rounded-md border border-border bg-surface-elevated pr-2.5 pl-7 text-[11px] text-foreground placeholder:text-foreground-muted outline-none focus:border-accent"
                    />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1" role="group" aria-label="Filter by category">
                    <button
                      type="button"
                      onClick={() => setColorFilter('all')}
                      className={cn(
                        'rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors',
                        colorFilter === 'all'
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-border bg-surface-elevated text-foreground-muted hover:text-foreground'
                      )}
                    >
                      All
                    </button>
                    {VIDEO_BOOKMARK_COLORS.map((color) => {
                      const count = bookmarks.filter((bm) => bm.color === color).length
                      if (count === 0) return null
                      const active = colorFilter === color
                      return (
                        <button
                          key={color}
                          type="button"
                          onClick={() => setColorFilter(active ? 'all' : color)}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors',
                            active
                              ? 'border-accent bg-accent-soft text-foreground'
                              : 'border-border bg-surface-elevated text-foreground-muted hover:text-foreground'
                          )}
                        >
                          <span className={cn('h-1.5 w-1.5 rounded-full', COLOR_STYLES[color].dot)} />
                          {COLOR_STYLES[color].label}
                        </button>
                      )
                    })}
                  </div>
                </>
              )}
            </div>

            {/* Drawer body */}
            {drawerTab === 'transcript' ? (
              <VideoTranscriptPane
                tracks={subtitleTracks}
                selectedTrackId={activeTrack?.id ?? ''}
                activeCueIndex={activeCueIndex}
                subtitleOffsetSeconds={subtitleOffsetSeconds}
                subtitleSize={subtitleSize}
                onSelectTrack={setSelectedTrackId}
                onLoadExternalSubtitle={() => void handleLoadExternalSubtitle()}
                onSubtitleOffsetChange={setSubtitleOffsetSeconds}
                onSubtitleSizeChange={setSubtitleSize}
                onSeek={(seconds) => seekTo(seconds)}
                onQuoteCue={handleQuoteCue}
              />
            ) : drawerTab === 'queue' ? (
              <VideoPlaylistPane
                playlist={playlist}
                autoPlayNext={videoAutoPlayNext}
                onToggleAutoPlayNext={(next) => toggleAutoPlayNext(next)}
                onSelectVideo={(siblingName) => navigateToSibling(siblingName, true)}
              />
            ) : drawerTab === 'note' && notesState?.noteMarkdown ? (
              <div className="min-h-0 min-w-0 overflow-y-auto overflow-x-hidden p-3">
                <div className="mb-2 flex items-center justify-between gap-2 rounded-md border border-border bg-surface-elevated px-2.5 py-1.5 text-[11px] text-foreground-muted">
                  <span>Live companion note preview</span>
                  <button
                    type="button"
                    onClick={() => void handleOpenNotesInTab(true)}
                    className="inline-flex shrink-0 items-center gap-1 font-medium text-accent hover:underline"
                  >
                    Edit in tab
                    <ExternalLink size={11} />
                  </button>
                </div>
                <div className="video-bookmark-markdown min-w-0 break-words text-[12px] leading-relaxed text-foreground-soft">
                  <MarkdownContent
                    content={notesState.noteMarkdown}
                    documentId={markdownContextDocId}
                    fallbackTitle={document.name}
                    theme={dark ? 'dark' : 'light'}
                    onOpenExternal={handleOpenExternal}
                    onOpenRelativeDocument={handleOpenRelative}
                  />
                </div>
              </div>
            ) : (
              <div className="min-h-0 min-w-0 overflow-y-auto overflow-x-hidden p-3">
                {composer && (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault()
                      void handleSaveBookmark()
                    }}
                    onKeyDown={handleComposerKeyDown}
                    className="mb-3 min-w-0 rounded-lg border border-accent-muted bg-surface-elevated p-3 shadow-xs"
                  >
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <strong className="truncate text-[12px] font-semibold text-foreground">
                        {composer.editingId ? 'Edit bookmark' : 'New bookmark'}
                      </strong>
                      <button
                        type="button"
                        onClick={() => setComposer(null)}
                        className="shrink-0 rounded p-1 text-foreground-muted hover:bg-surface-hover hover:text-foreground"
                        aria-label="Cancel bookmark"
                      >
                        <X size={13} />
                      </button>
                    </div>

                    {/* Container-responsive Start / End timestamps (size=1 + min-w-0 prevents clipping!) */}
                    <div className="mt-2.5 grid min-w-0 grid-cols-1 gap-2 @[290px]:grid-cols-2">
                      <div className="min-w-0">
                        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-foreground-muted" htmlFor="bm-start">
                          Start time
                        </label>
                        <div className="flex min-w-0 items-center gap-1">
                          <input
                            id="bm-start"
                            type="text"
                            size={1}
                            value={composer.startInput}
                            onChange={(event) => setComposer({ ...composer, startInput: event.target.value })}
                            placeholder="00:00"
                            className="h-7 w-full min-w-0 flex-1 rounded-md border border-border bg-surface px-2 font-mono text-[11px] text-foreground tabular-nums outline-none focus:border-accent"
                          />
                          <button
                            type="button"
                            onClick={() => setComposer({ ...composer, startInput: formatVideoTimestamp(videoRef.current?.currentTime ?? 0) })}
                            className="h-7 shrink-0 rounded-md border border-border bg-surface px-1.5 text-[10px] font-medium text-foreground-soft transition-colors hover:bg-surface-hover hover:text-foreground"
                            title="Set start to current video time"
                          >
                            Now
                          </button>
                        </div>
                      </div>

                      <div className="min-w-0">
                        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-foreground-muted" htmlFor="bm-end">
                          End time (optional)
                        </label>
                        <div className="flex min-w-0 items-center gap-1">
                          <input
                            id="bm-end"
                            type="text"
                            size={1}
                            value={composer.endInput}
                            onChange={(event) => setComposer({ ...composer, endInput: event.target.value })}
                            placeholder="Clip end"
                            className="h-7 w-full min-w-0 flex-1 rounded-md border border-border bg-surface px-2 font-mono text-[11px] text-foreground tabular-nums outline-none focus:border-accent"
                          />
                          <button
                            type="button"
                            onClick={() => setComposer({ ...composer, endInput: formatVideoTimestamp(videoRef.current?.currentTime ?? 0) })}
                            className="h-7 shrink-0 rounded-md border border-border bg-surface px-1.5 text-[10px] font-medium text-foreground-soft transition-colors hover:bg-surface-hover hover:text-foreground"
                            title="Set clip end to current video time"
                          >
                            Now
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Color category tags */}
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5" role="group" aria-label="Bookmark category">
                      {VIDEO_BOOKMARK_COLORS.map((color) => {
                        const selected = composer.color === color
                        return (
                          <button
                            key={color}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => setComposer({ ...composer, color })}
                            className={cn(
                              'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors',
                              selected
                                ? 'border-accent bg-accent-soft text-foreground'
                                : 'border-border bg-surface text-foreground-muted hover:text-foreground'
                            )}
                          >
                            <span className={cn('h-2 w-2 rounded-full', COLOR_STYLES[color].dot)} />
                            {COLOR_STYLES[color].label}
                          </button>
                        )
                      })}
                    </div>

                    {/* Title */}
                    <div className="mt-2.5 min-w-0">
                      <label className="sr-only" htmlFor="bm-title">Bookmark title</label>
                      <input
                        ref={titleInputRef}
                        id="bm-title"
                        type="text"
                        size={1}
                        value={composer.title}
                        onChange={(event) => setComposer({ ...composer, title: event.target.value })}
                        placeholder="Bookmark title (optional)…"
                        className="h-8 w-full min-w-0 rounded-md border border-border bg-surface px-2.5 text-[12px] font-medium text-foreground placeholder:text-foreground-muted outline-none focus:border-accent"
                      />
                    </div>

                    {/* Markdown body + Write/Preview + Capture Frame */}
                    <div className="mt-2 min-w-0">
                      <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
                        <div className="inline-flex rounded-md border border-border bg-surface p-0.5 text-[10px]">
                          <button
                            type="button"
                            onClick={() => setComposer({ ...composer, preview: false })}
                            className={cn(
                              'rounded px-2 py-0.5 font-medium transition-colors',
                              !composer.preview ? 'bg-surface-elevated text-foreground shadow-2xs' : 'text-foreground-muted hover:text-foreground'
                            )}
                          >
                            Markdown
                          </button>
                          <button
                            type="button"
                            onClick={() => setComposer({ ...composer, preview: true })}
                            className={cn(
                              'rounded px-2 py-0.5 font-medium transition-colors',
                              composer.preview ? 'bg-surface-elevated text-foreground shadow-2xs' : 'text-foreground-muted hover:text-foreground'
                            )}
                          >
                            Preview
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={capturingFrame}
                          onClick={() => void handleCaptureFrame()}
                          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border bg-surface px-2 text-[10px] font-medium text-foreground-soft transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-50"
                          title="Save current frame as PNG in LiResearch Notes/assets and insert into Markdown"
                        >
                          <Camera size={11} />
                          {capturingFrame ? 'Capturing…' : 'Capture frame'}
                        </button>
                      </div>

                      {composer.preview ? (
                        <div className="min-h-[92px] min-w-0 overflow-hidden break-words rounded-md border border-border bg-surface p-2.5 text-[12px]">
                          {composer.body.trim() ? (
                            <MarkdownContent
                              content={composer.body}
                              documentId={markdownContextDocId}
                              fallbackTitle={composer.title || 'Bookmark'}
                              theme={dark ? 'dark' : 'light'}
                              onOpenExternal={handleOpenExternal}
                              onOpenRelativeDocument={handleOpenRelative}
                            />
                          ) : (
                            <p className="m-0 text-[11px] text-foreground-muted italic">Nothing to preview yet.</p>
                          )}
                        </div>
                      ) : (
                        <textarea
                          ref={bodyTextareaRef}
                          rows={4}
                          value={composer.body}
                          onChange={(event) => setComposer({ ...composer, body: event.target.value })}
                          placeholder="Write notes in Markdown (lists, quotes, math, checklists)…"
                          aria-label="Bookmark Markdown note"
                          className="w-full min-w-0 resize-y rounded-md border border-border bg-surface p-2 font-mono text-[11px] leading-relaxed text-foreground placeholder:text-foreground-muted outline-none focus:border-accent"
                        />
                      )}
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] text-foreground-muted">⌘↵ save · Esc cancel</span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setComposer(null)}
                          className="h-7 rounded-md border border-border bg-surface px-2.5 text-[11px] font-medium text-foreground-soft transition-colors hover:bg-surface-hover hover:text-foreground"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={savingBookmark}
                          className="inline-flex h-7 items-center gap-1 rounded-md bg-accent px-3 text-[11px] font-semibold text-accent-contrast transition-[transform,opacity] duration-[140ms] active:scale-[.97] hover:opacity-90 disabled:opacity-60"
                        >
                          <Check size={12} />
                          {savingBookmark ? 'Saving…' : 'Save bookmark'}
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {loadingNotes && !notesState ? (
                  <div className="py-10 text-center text-[11px] text-foreground-muted">
                    Loading bookmarks…
                  </div>
                ) : filteredBookmarks.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border px-4 py-7 text-center">
                    <BookmarkPlus size={20} className="mx-auto text-foreground-muted" />
                    <p className="mt-2.5 mb-1 text-[12px] font-medium text-foreground">
                      {bookmarks.length === 0 ? 'No bookmarks yet' : 'No matching bookmarks'}
                    </p>
                    <p className="m-0 text-[11px] leading-relaxed text-foreground-muted">
                      {bookmarks.length === 0
                        ? 'Press B (or I / O for a clip) to capture the current timestamp with a Markdown note. Your file saves automatically in LiResearch Notes.'
                        : 'Try clearing the search query or category filter.'}
                    </p>
                    {bookmarks.length === 0 && !composer && (
                      <button
                        type="button"
                        onClick={() => openNewBookmarkComposer()}
                        className="mt-3 inline-flex h-7 items-center gap-1.5 rounded-md bg-accent px-3 text-[11px] font-semibold text-accent-contrast transition-[transform,opacity] duration-[140ms] active:scale-[.97] hover:opacity-90"
                      >
                        <BookmarkPlus size={13} />
                        Bookmark {formatVideoTimestamp(emptyCtaSecond)}
                      </button>
                    )}
                  </div>
                ) : (
                  <ul className="m-0 flex min-w-0 list-none flex-col gap-2.5 p-0">
                    {filteredBookmarks.map((bookmark) => {
                      const hasRange = bookmark.endSeconds !== undefined && bookmark.endSeconds > bookmark.startSeconds
                      const isLoopingThis = Boolean(
                        hasRange &&
                        loopRange &&
                        Math.abs(loopRange.startSeconds - bookmark.startSeconds) < 0.05 &&
                        Math.abs(loopRange.endSeconds - (bookmark.endSeconds ?? 0)) < 0.05
                      )
                      return (
                        <VideoBookmarkCard
                          key={bookmark.id}
                          bookmark={bookmark}
                          active={bookmark.id === activeBookmarkId}
                          isLoopingThis={isLoopingThis}
                          dark={dark}
                          markdownContextDocId={markdownContextDocId}
                          onSeek={seekTo}
                          onToggleLoop={handleToggleLoop}
                          onCopyLink={handleCopyBookmarkLink}
                          onEdit={openEditBookmarkComposer}
                          onDelete={handleDeleteBookmark}
                          onOpenExternal={handleOpenExternal}
                          onOpenRelativeDocument={handleOpenRelative}
                        />
                      )
                    })}
                  </ul>
                )}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}
