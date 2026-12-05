import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DocumentView } from '@renderer/components/DocumentView'
import { VideoDocument } from '@renderer/document-adapters/VideoDocument'
import { getDocumentRuntime } from '@renderer/document-adapters/runtime'
import { useAppStore } from '@renderer/store/app-store'
import type {
  AppSettings,
  BinaryOpenDocument,
  LiResearchApi,
  VideoNotesState,
  VideoPlaylistState
} from '@shared/contracts'
import { DOCUMENT_CAPABILITIES } from '@shared/documents'
import { DEFAULT_READING_SETTINGS } from '@shared/reading'

const FILE_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'

function makeVideoDocument(): BinaryOpenDocument {
  return {
    id: FILE_ID,
    environmentId: '33333333-3333-4333-8333-333333333333',
    projectId: PROJECT_ID,
    relativePath: 'interviews/session-01.mp4',
    name: 'session-01.mp4',
    location: 'Research › interviews/session-01.mp4',
    fullPath: '/Research/interviews/session-01.mp4',
    documentKind: 'video',
    capabilities: DOCUMENT_CAPABILITIES.video,
    revision: { mtimeMs: 1, size: 4096, sha256: 'a'.repeat(64) },
    session: {
      id: '44444444-4444-4444-8444-444444444444',
      url: 'liresearch-document://session/44444444-4444-4444-8444-444444444444',
      byteLength: 4096
    },
    status: 'saved',
    editorScrollTop: 0,
    editorSelection: 0,
    binaryDirty: false,
    adapterRevision: 0,
    loadGeneration: 1
  }
}

describe('VideoDocument player and Markdown bookmark drawer', () => {
  const getNotes = vi.fn()
  const saveBookmark = vi.fn()
  const deleteBookmark = vi.fn()
  const captureFrame = vi.fn()
  const getPlaybackState = vi.fn()
  const savePlaybackState = vi.fn()
  const listPlaylist = vi.fn()
  const pickSubtitle = vi.fn()
  const setPlaying = vi.fn()
  const getCapabilities = vi.fn()
  const openVideoNotes = vi.fn()
  const openSiblingVideo = vi.fn()
  const updateSettings = vi.fn()
  const openExternal = vi.fn()
  const revealTracked = vi.fn()
  const originalOpenVideoNotes = useAppStore.getState().openVideoNotes
  const originalOpenSiblingVideo = useAppStore.getState().openSiblingVideo
  const originalUpdateSettings = useAppStore.getState().updateSettings
  const originalSettings = useAppStore.getState().settings

  const baseSettings: AppSettings = {
    theme: 'system',
    accent: 'indigo',
    themePreset: 'liresearch',
    sidebarWidth: 320,
    sidebarCollapsed: false,
    completedOnboardingVersion: 1,
    videoAutoPlayNext: true,
    videoHardwareAcceleration: true,
    ...DEFAULT_READING_SETTINGS
  }

  const defaultPlaylist: VideoPlaylistState = {
    folderLabel: 'interviews',
    currentIndex: 0,
    items: [
      { name: 'session-01.mp4', current: true },
      { name: 'session-02.mp4', current: false, resumePositionSeconds: 45 },
      { name: 'session-10.mp4', current: false }
    ]
  }

  const emptyState: VideoNotesState = {
    videoFileId: FILE_ID,
    projectId: PROJECT_ID,
    projectName: 'Research',
    noteRelativePath: 'LiResearch Notes/session-01.md',
    noteFullPath: '/Research/LiResearch Notes/session-01.md',
    noteDisplayPath: 'Research / LiResearch Notes / session-01.md',
    exists: false,
    bookmarks: []
  }

  const populatedState: VideoNotesState = {
    ...emptyState,
    exists: true,
    bookmarks: [
      {
        id: 'bm_1',
        startSeconds: 75,
        endSeconds: 95,
        title: 'Key quote',
        body: 'Important **research** quote.',
        color: 'amber'
      }
    ]
  }

  beforeEach(() => {
    window.localStorage.clear()
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn()
      }))
    })
    getNotes.mockResolvedValue({ ok: true, value: emptyState })
    saveBookmark.mockResolvedValue({ ok: true, value: populatedState })
    deleteBookmark.mockResolvedValue({ ok: true, value: { ...populatedState, bookmarks: [] } })
    getPlaybackState.mockResolvedValue({ ok: true, value: null })
    savePlaybackState.mockResolvedValue({ ok: true, value: undefined })
    listPlaylist.mockResolvedValue({ ok: true, value: defaultPlaylist })
    pickSubtitle.mockResolvedValue({ ok: true, value: null })
    setPlaying.mockResolvedValue({ ok: true, value: undefined })
    getCapabilities.mockResolvedValue({
      ok: true,
      value: {
        hardwareAccelerationRequested: true,
        hardwareDecodeStatus: 'enabled',
        hardwareDecodeActive: true
      }
    })
    openVideoNotes.mockResolvedValue(undefined)
    openSiblingVideo.mockResolvedValue(undefined)
    updateSettings.mockImplementation(async (patch: Partial<AppSettings>) => {
      useAppStore.setState((state) => ({
        settings: { ...state.settings, ...patch }
      }))
    })
    openExternal.mockResolvedValue({ ok: true, value: undefined })
    revealTracked.mockResolvedValue({ ok: true, value: undefined })

    Object.defineProperty(window, 'liresearch', {
      configurable: true,
      value: {
        video: {
          getNotes,
          saveBookmark,
          deleteBookmark,
          captureFrame,
          getPlaybackState,
          savePlaybackState,
          listPlaylist,
          pickSubtitle,
          setPlaying,
          getCapabilities
        },
        files: { revealTracked },
        system: { openExternal }
      } as unknown as LiResearchApi
    })
    useAppStore.setState({
      openVideoNotes,
      openSiblingVideo,
      updateSettings,
      settings: baseSettings,
      persistedSettings: baseSettings,
      pendingVideoAutoPlay: null
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    useAppStore.setState({
      openVideoNotes: originalOpenVideoNotes,
      openSiblingVideo: originalOpenSiblingVideo,
      updateSettings: originalUpdateSettings,
      settings: originalSettings,
      persistedSettings: originalSettings,
      pendingVideoAutoPlay: null
    })
  })

  it('displays the project LiResearch Notes path, creates a timed Markdown bookmark, seeks via runtime, and deletes cleanly', async () => {
    render(<VideoDocument document={makeVideoDocument()} />)

    const videoEl = document.querySelector('video') as HTMLVideoElement
    expect(videoEl).toBeTruthy()
    Object.defineProperty(videoEl, 'duration', { configurable: true, value: 300 })
    Object.defineProperty(videoEl, 'readyState', { configurable: true, value: 4 })
    fireEvent(videoEl, new Event('loadedmetadata'))

    const pathLabels = await screen.findAllByText(/Research \/ LiResearch Notes \/ session-01\.md/i)
    expect(pathLabels.length).toBeGreaterThan(0)

    // Open composer with current timestamp and save a range bookmark with Markdown note.
    videoEl.currentTime = 75
    fireEvent(videoEl, new Event('timeupdate'))
    fireEvent.click(screen.getByRole('button', { name: /Bookmark 01:15/i }))

    const startInput = screen.getByLabelText('Start time') as HTMLInputElement
    expect(startInput.value).toBe('01:15')
    fireEvent.change(screen.getByLabelText('End time (optional)'), { target: { value: '01:35' } })
    fireEvent.click(screen.getByRole('button', { name: 'Quote' }))
    fireEvent.change(screen.getByLabelText('Bookmark title'), { target: { value: 'Key quote' } })
    fireEvent.change(screen.getByLabelText('Bookmark Markdown note'), {
      target: { value: 'Important **research** quote.' }
    })
    fireEvent.click(screen.getByRole('button', { name: /Save bookmark/i }))

    await waitFor(() => {
      expect(saveBookmark).toHaveBeenCalledWith(expect.objectContaining({
        fileId: FILE_ID,
        preferredProjectId: PROJECT_ID,
        videoDuration: 300,
        bookmark: {
          startSeconds: 75,
          endSeconds: 95,
          title: 'Key quote',
          body: 'Important **research** quote.',
          color: 'amber'
        }
      }))
    })

    // Bookmark card and timeline pin render with rendered Markdown and clickable timestamp.
    expect(await screen.findByText('Key quote')).toBeVisible()
    expect(screen.getByText('research')).toBeVisible()
    expect(screen.getByRole('button', { name: /Jump to bookmark at 01:15: Key quote/i })).toBeInTheDocument()

    // Runtime seekTo (used by Markdown #t= deep links) seeks the video and displays clip loop badge.
    const runtime = getDocumentRuntime(FILE_ID)
    expect(runtime?.seekTo).toBeTypeOf('function')
    runtime?.seekTo?.(75, 95)
    expect(videoEl.currentTime).toBe(75)
    expect(await screen.findByText(/Looping 01:15–01:35/i)).toBeVisible()

    // Open Notes opens the companion Markdown file in a tab.
    fireEvent.click(screen.getByRole('button', { name: /Open Notes/i }))
    expect(openVideoNotes).toHaveBeenCalledWith(FILE_ID, PROJECT_ID)

    // Deleting removes the bookmark cleanly.
    fireEvent.click(screen.getByRole('button', { name: /Delete bookmark Key quote/i }))
    await waitFor(() => {
      expect(deleteBookmark).toHaveBeenCalledWith({
        fileId: FILE_ID,
        preferredProjectId: PROJECT_ID,
        bookmarkId: 'bm_1'
      })
    })
  })

  it('preserves the exact <video> DOM node and playback position when toggling the bookmarks panel and supports interactive transcript quoting', async () => {
    const withTranscript: VideoNotesState = {
      ...populatedState,
      videoLinkPath: '../interviews/session-01.mp4',
      subtitleTracks: [
        {
          id: 'srt:session-01.en.srt',
          label: 'en (SRT)',
          language: 'en',
          format: 'srt',
          vttContent: 'WEBVTT\n\n00:00:12.000 --> 00:00:18.500\nLatency dropped by forty percent.\n'
        }
      ],
      subtitleVtt: 'WEBVTT\n\n00:00:12.000 --> 00:00:18.500\nLatency dropped by forty percent.\n',
      subtitleLabel: 'en (SRT)'
    }
    getNotes.mockResolvedValue({ ok: true, value: withTranscript })

    render(<VideoDocument document={makeVideoDocument()} />)

    const initialVideo = document.querySelector('video') as HTMLVideoElement
    expect(initialVideo).toBeTruthy()
    Object.defineProperty(initialVideo, 'duration', { configurable: true, value: 300 })
    Object.defineProperty(initialVideo, 'readyState', { configurable: true, value: 4 })
    fireEvent(initialVideo, new Event('loadedmetadata'))
    initialVideo.currentTime = 42.5

    // Toggle drawer closed and back open — <video> element identity & time MUST NOT reset!
    fireEvent.click(screen.getByRole('button', { name: 'Hide bookmarks panel' }))
    expect(document.querySelector('video')).toBe(initialVideo)
    expect(initialVideo.currentTime).toBe(42.5)

    fireEvent.click(screen.getByRole('button', { name: 'Show bookmarks panel' }))
    expect(document.querySelector('video')).toBe(initialVideo)
    expect(initialVideo.currentTime).toBe(42.5)

    // Switch to Transcript tab, verify cue, and click Quote → Bookmark pre-fill!
    const transcriptTab = await screen.findByRole('tab', { name: /Transcript/i })
    fireEvent.click(transcriptTab)
    expect(await screen.findByText('Latency dropped by forty percent.')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: /Quote line at 00:12/i }))
    expect((screen.getByLabelText('Start time') as HTMLInputElement).value).toBe('00:12')
    expect((screen.getByLabelText('End time (optional)') as HTMLInputElement).value).toBe('00:18')
    expect((screen.getByLabelText('Bookmark Markdown note') as HTMLTextAreaElement).value).toContain(
      '> Latency dropped by forty percent.'
    )
  })

  it('supports Continue to next file countdown, persistent auto-next toggle, Queue navigation, smart unfinished resume, external subtitles, and sleep prevention', async () => {
    getPlaybackState.mockResolvedValue({
      ok: true,
      value: { fileId: FILE_ID, positionSeconds: 95, playbackRate: 1.5, updatedAt: 1 }
    })
    pickSubtitle.mockResolvedValue({
      ok: true,
      value: {
        id: 'external:/tmp/external.srt',
        label: 'external.srt',
        format: 'srt',
        vttContent: 'WEBVTT\n\n00:00:05.000 --> 00:00:08.000\nExternal subtitle line.\n'
      }
    })

    render(<VideoDocument document={makeVideoDocument()} />)

    const videoEl = document.querySelector('video') as HTMLVideoElement
    Object.defineProperty(videoEl, 'duration', { configurable: true, value: 300 })
    Object.defineProperty(videoEl, 'readyState', { configurable: true, value: 4 })
    fireEvent(videoEl, new Event('loadedmetadata'))

    // Smart unfinished resume restores 95s and shows Start over pill.
    expect(await screen.findByText('Resumed at 01:35')).toBeVisible()
    expect(videoEl.currentTime).toBe(95)
    expect(videoEl.playbackRate).toBe(1.5)

    fireEvent.click(screen.getByRole('button', { name: 'Start over' }))
    expect(videoEl.currentTime).toBe(0)

    // Playing engages display sleep prevention; pausing releases it.
    fireEvent(videoEl, new Event('play'))
    await waitFor(() => expect(setPlaying).toHaveBeenCalledWith(true))
    fireEvent(videoEl, new Event('pause'))
    await waitFor(() => expect(setPlaying).toHaveBeenCalledWith(false))

    // Ending resets saved position to 0 and triggers Up Next countdown when auto-next is enabled.
    videoEl.currentTime = 299
    fireEvent(videoEl, new Event('ended'))

    await waitFor(() => {
      expect(savePlaybackState).toHaveBeenCalledWith(expect.objectContaining({
        fileId: FILE_ID,
        positionSeconds: 0,
        playbackRate: 1.5
      }))
    })
    expect(await screen.findByText(/Up next in 5s/i)).toBeVisible()
    expect(screen.getByText('session-02.mp4')).toBeVisible()

    // Clicking Play now advances with autoPlay enabled.
    fireEvent.click(screen.getByRole('button', { name: /Play now/i }))
    expect(openSiblingVideo).toHaveBeenCalledWith(FILE_ID, 'session-02.mp4', {
      autoPlay: true,
      playbackRate: 1.5
    })

    // Turning Auto-next off prevents Up Next countdown on ended.
    fireEvent.click(screen.getByRole('button', { name: 'Disable continue to next file' }))
    await waitFor(() => {
      expect(updateSettings).toHaveBeenCalledWith({ videoAutoPlayNext: false })
    })
    fireEvent(videoEl, new Event('ended'))
    expect(screen.queryByText(/Up next in/i)).not.toBeInTheDocument()

    // Queue tab lists sibling videos with resume badges and navigates on click.
    fireEvent.click(screen.getByRole('tab', { name: /Queue/i }))
    expect(await screen.findByText('Resume 00:45')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /session-10\.mp4/i }))
    expect(openSiblingVideo).toHaveBeenCalledWith(FILE_ID, 'session-10.mp4', {
      autoPlay: true,
      playbackRate: 1.5
    })

    // External subtitle picker loads a subtitle track and renders it in the Transcript pane.
    fireEvent.click(screen.getByRole('tab', { name: /Transcript/i }))
    fireEvent.click(screen.getByRole('button', { name: /Load \.srt \/ \.vtt/i }))
    await waitFor(() => expect(pickSubtitle).toHaveBeenCalledOnce())
    expect(await screen.findByText('External subtitle line.')).toBeVisible()
  })

  it('keeps right sidebar hidden, preserves fullscreen DOM host & preferences, and saves previous position when advancing to the next video', async () => {
    const secondFileId = '55555555-5555-4555-8555-555555555555'
    const firstVideo = makeVideoDocument()
    const secondVideo: BinaryOpenDocument = {
      ...firstVideo,
      id: secondFileId,
      relativePath: 'interviews/session-02.mp4',
      name: 'session-02.mp4',
      location: 'Research › interviews/session-02.mp4',
      fullPath: '/Research/interviews/session-02.mp4',
      session: {
        id: '66666666-6666-4666-8666-666666666666',
        url: 'liresearch-document://session/66666666-6666-4666-8666-666666666666',
        byteLength: 8192
      }
    }

    const playSpy = vi.fn().mockResolvedValue(undefined)
    useAppStore.setState({
      documents: [firstVideo, secondVideo],
      activeFileId: firstVideo.id,
      pendingVideoAutoPlay: null
    })

    const view = render(<DocumentView />)

    // Wait for lazy VideoDocument adapter to mount inside DocumentView.
    const initialVideo = (await waitFor(() => {
      const el = document.querySelector('video')
      expect(el).toBeTruthy()
      return el
    })) as HTMLVideoElement
    initialVideo.play = playSpy
    Object.defineProperty(initialVideo, 'duration', { configurable: true, value: 300 })
    Object.defineProperty(initialVideo, 'readyState', { configurable: true, value: 4 })
    fireEvent(initialVideo, new Event('loadedmetadata'))

    // Hide the right sidebar and lower volume to 40%.
    fireEvent.click(screen.getByRole('button', { name: 'Hide bookmarks panel' }))
    expect(screen.queryByRole('complementary', { name: 'Video bookmarks and notes' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Volume'), { target: { value: '0.4' } })
    expect(initialVideo.volume).toBeCloseTo(0.4)

    // Advance playback on video 1 to 02:00 (120s) and simulate active fullscreen on the video host container.
    initialVideo.currentTime = 120
    fireEvent(initialVideo, new Event('timeupdate'))
    const fullscreenHost = initialVideo.parentElement?.parentElement as HTMLElement
    expect(fullscreenHost).toBeTruthy()
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: fullscreenHost })
    fireEvent(document, new Event('fullscreenchange'))
    expect((await screen.findAllByRole('button', { name: 'Exit fullscreen' })).length).toBeGreaterThan(0)

    // Switch to the next video with auto-play queued (as Auto-next does).
    savePlaybackState.mockClear()
    act(() => {
      useAppStore.setState({
        activeFileId: secondVideo.id,
        pendingVideoAutoPlay: { fileId: secondVideo.id, playbackRate: 1.25 }
      })
    })

    await waitFor(() => {
      expect(document.querySelector('video')?.getAttribute('src')).toBe(secondVideo.session.url)
    })

    // 1. Exact same <video> and fullscreen host DOM elements stay mounted (browser does NOT exit fullscreen).
    expect(document.querySelector('video')).toBe(initialVideo)
    expect(fullscreenHost.isConnected).toBe(true)
    expect(screen.getAllByText('session-02.mp4').length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: 'Exit fullscreen' }).length).toBeGreaterThan(0)

    // 2. Right sidebar stays hidden until the user manually shows it.
    expect(screen.queryByRole('complementary', { name: 'Video bookmarks and notes' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show bookmarks panel' })).toBeInTheDocument()

    // 3. Video 1's mid-video resume time (120s) was preserved accurately (not overwritten with 0 on src swap).
    expect(savePlaybackState).toHaveBeenCalledWith(expect.objectContaining({
      fileId: firstVideo.id,
      positionSeconds: 120
    }))

    // 4. Video 2 loads metadata, preserves 40% volume + carried 1.25x speed, and auto-plays seamlessly.
    fireEvent(initialVideo, new Event('loadedmetadata'))
    await waitFor(() => expect(playSpy).toHaveBeenCalled())
    expect(initialVideo.volume).toBeCloseTo(0.4)
    expect(initialVideo.playbackRate).toBe(1.25)

    // 5. Even after a full unmount/remount (e.g., switching to a Markdown tab and returning, or app restart),
    //    the hidden right sidebar and volume preference remain persisted.
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null })
    view.unmount()

    render(<VideoDocument document={secondVideo} />)
    expect(screen.queryByRole('complementary', { name: 'Video bookmarks and notes' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show bookmarks panel' })).toBeInTheDocument()
    const remountedVideo = document.querySelector('video') as HTMLVideoElement
    expect(remountedVideo.volume).toBeCloseTo(0.4)
  })
})
