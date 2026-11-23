import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VideoDocument } from '@renderer/document-adapters/VideoDocument'
import { getDocumentRuntime } from '@renderer/document-adapters/runtime'
import { useAppStore } from '@renderer/store/app-store'
import type {
  BinaryOpenDocument,
  LiResearchApi,
  VideoNotesState
} from '@shared/contracts'
import { DOCUMENT_CAPABILITIES } from '@shared/documents'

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
  const openVideoNotes = vi.fn()
  const openExternal = vi.fn()
  const revealTracked = vi.fn()
  const originalOpenVideoNotes = useAppStore.getState().openVideoNotes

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
    openVideoNotes.mockResolvedValue(undefined)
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
          savePlaybackState
        },
        files: { revealTracked },
        system: { openExternal }
      } as unknown as LiResearchApi
    })
    useAppStore.setState({ openVideoNotes })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    useAppStore.setState({ openVideoNotes: originalOpenVideoNotes })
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
})
