import type {
  CreatableDocumentKind,
  DocumentCapabilities,
  DocumentKind,
  TextDocumentKind
} from './contracts'

export const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'webm', 'mov', 'mkv'] as const
export const DOCUMENT_EXTENSIONS = [
  'md',
  'markdown',
  'html',
  'htm',
  'docx',
  'pdf',
  'xlsx',
  'pptx',
  ...VIDEO_EXTENSIONS
] as const
export const DOCUMENT_EXTENSION_PATTERN = /\.(?:md|markdown|html?|docx|pdf|xlsx|pptx|mp4|m4v|webm|mov|mkv)$/i
export const MAX_DROPPED_DOCUMENTS = 20
export const DOCUMENT_KINDS = ['markdown', 'html', 'docx', 'pdf', 'xlsx', 'pptx', 'video'] as const satisfies readonly DocumentKind[]
export const DEFAULT_PROJECT_DOCUMENT_KINDS = ['markdown'] as const satisfies readonly DocumentKind[]
export const ALL_PROJECT_DOCUMENT_KINDS = [...DOCUMENT_KINDS]

export const DOCUMENT_CAPABILITIES: Record<DocumentKind, DocumentCapabilities> = {
  markdown: {
    edit: true,
    preview: true,
    split: true,
    outline: true,
    search: true,
    undoRedo: true,
    save: true,
    saveAs: true,
    exportPdf: true,
    exportDocx: true,
    comments: false,
    trackedChanges: false,
    annotations: false,
    forms: false,
    pageTools: false
  },
  html: {
    edit: true,
    preview: true,
    split: true,
    outline: true,
    search: true,
    undoRedo: true,
    save: true,
    saveAs: true,
    exportPdf: false,
    exportDocx: false,
    comments: false,
    trackedChanges: false,
    annotations: false,
    forms: false,
    pageTools: false
  },
  docx: {
    edit: true,
    preview: true,
    split: false,
    outline: true,
    search: true,
    undoRedo: true,
    save: true,
    saveAs: true,
    exportPdf: false,
    exportDocx: false,
    comments: true,
    trackedChanges: true,
    annotations: false,
    forms: false,
    pageTools: false
  },
  pdf: {
    edit: true,
    preview: true,
    split: false,
    outline: true,
    search: true,
    undoRedo: true,
    save: true,
    saveAs: true,
    exportPdf: false,
    exportDocx: false,
    comments: true,
    trackedChanges: false,
    annotations: true,
    forms: true,
    pageTools: true
  },
  xlsx: {
    edit: true,
    preview: true,
    split: false,
    outline: false,
    search: true,
    undoRedo: true,
    save: true,
    saveAs: true,
    exportPdf: false,
    exportDocx: false,
    comments: false,
    trackedChanges: false,
    annotations: false,
    forms: false,
    pageTools: false
  },
  pptx: {
    edit: true,
    preview: true,
    split: false,
    outline: false,
    search: true,
    undoRedo: true,
    save: true,
    saveAs: true,
    exportPdf: false,
    exportDocx: false,
    comments: true,
    trackedChanges: false,
    annotations: false,
    forms: false,
    pageTools: false
  },
  video: {
    edit: false,
    preview: true,
    split: false,
    outline: false,
    search: false,
    undoRedo: false,
    save: false,
    saveAs: false,
    exportPdf: false,
    exportDocx: false,
    comments: false,
    trackedChanges: false,
    annotations: true,
    forms: false,
    pageTools: false
  }
}

export function documentKindFromName(name: string): DocumentKind | null {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return null
  const extension = name.slice(dot).toLowerCase()
  if (extension === '.md' || extension === '.markdown') return 'markdown'
  if (extension === '.html' || extension === '.htm') return 'html'
  if (extension === '.docx') return 'docx'
  if (extension === '.pdf') return 'pdf'
  if (extension === '.xlsx') return 'xlsx'
  if (extension === '.pptx') return 'pptx'
  if (extension === '.mp4' || extension === '.m4v' || extension === '.webm' || extension === '.mov' || extension === '.mkv') {
    return 'video'
  }
  return null
}

export function videoMimeTypeFromName(name: string): string {
  const dot = name.lastIndexOf('.')
  const extension = dot >= 0 ? name.slice(dot).toLowerCase() : ''
  if (extension === '.webm') return 'video/webm'
  if (extension === '.mkv') return 'video/x-matroska'
  // Chromium on macOS rejects `video/quicktime` in canPlayType, while ISO-BMFF
  // QuickTime (.mov) files carrying H.264/HEVC + AAC demux cleanly as video/mp4.
  return 'video/mp4'
}

export function isDocumentKind(value: unknown): value is DocumentKind {
  return typeof value === 'string' && (DOCUMENT_KINDS as readonly string[]).includes(value)
}

export function isSupportedDocumentName(name: string): boolean {
  return documentKindFromName(name) !== null
}

export function isTextDocumentKind(kind: DocumentKind): kind is TextDocumentKind {
  return kind === 'markdown' || kind === 'html'
}

export function defaultExtensionForKind(kind: CreatableDocumentKind): string {
  if (kind === 'markdown') return '.md'
  if (kind === 'html') return '.html'
  if (kind === 'docx') return '.docx'
  if (kind === 'xlsx') return '.xlsx'
  return '.pptx'
}

export function defaultNameForKind(kind: CreatableDocumentKind): string {
  if (kind === 'markdown') return 'Untitled.md'
  if (kind === 'html') return 'Untitled.html'
  if (kind === 'docx') return 'Untitled.docx'
  if (kind === 'xlsx') return 'Untitled.xlsx'
  return 'Untitled.pptx'
}
