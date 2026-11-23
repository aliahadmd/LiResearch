import { z } from 'zod'
import {
  MAX_DOCUMENT_BYTES,
  MAX_SEARCH_DOCUMENT_BYTES,
  MAX_VIDEO_FRAME_BYTES
} from './limits'
import { THEME_PRESETS, VIDEO_BOOKMARK_COLORS } from './contracts'
import {
  READING_COLUMN_WIDTHS,
  READING_FONTS,
  READING_FONT_SIZE_MAX,
  READING_FONT_SIZE_MIN,
  READING_LINE_HEIGHTS,
  READING_SURFACES
} from './reading'

const searchBufferSchema = z.string()
  .max(MAX_SEARCH_DOCUMENT_BYTES)
  .refine(
    (content) => Buffer.byteLength(content, 'utf8') <= MAX_SEARCH_DOCUMENT_BYTES,
    'Search buffer exceeds the 10 MiB limit.'
  )

export const documentContentSchema = z.string()
  .max(MAX_DOCUMENT_BYTES)
  .refine(
    (content) => Buffer.byteLength(content, 'utf8') <= MAX_DOCUMENT_BYTES,
    'Document exceeds the 20 MiB limit.'
  )

export const idSchema = z.string().uuid()

export const relativePathSchema = z
  .string()
  .max(4096)
  .refine((value) => !value.includes('\0'), 'Path contains an invalid character')

export const environmentNameSchema = z.string().trim().min(1).max(60)

export const fileRevisionSchema = z.object({
  mtimeMs: z.number().finite().nonnegative(),
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  lineEnding: z.enum(['LF', 'CRLF']).optional(),
  hasBom: z.boolean().optional()
})

export const documentTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('project'), projectId: idSchema, relativePath: relativePathSchema }),
  z.object({ kind: z.literal('tracked'), fileId: idSchema })
])

const globalSearchScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('environment') }),
  z.object({ kind: z.literal('project'), projectId: idSchema }),
  z.object({ kind: z.literal('standalone') })
])

export const globalSearchRequestSchema = z.object({
  query: z.string().trim().min(1).max(500)
    .refine((value) => !/[\0\r\n]/.test(value), 'Search contains an invalid character'),
  matchCase: z.boolean(),
  wholeWord: z.boolean(),
  scope: globalSearchScopeSchema,
  bufferOverrides: z.array(z.discriminatedUnion('kind', [
    z.object({
      fileId: idSchema,
      kind: z.literal('text'),
      content: searchBufferSchema
    }),
    z.object({
      fileId: idSchema,
      kind: z.literal('spreadsheet'),
      cells: z.array(z.object({
        sheetName: z.string().min(1).max(31),
        address: z.string().regex(/^[A-Z]{1,3}[1-9]\d{0,6}$/),
        row: z.number().int().min(1).max(1_048_576),
        column: z.number().int().min(1).max(16_384),
        value: z.string().max(32_768),
        formula: z.string().max(8_192).optional()
      })).max(200_000)
    }),
    z.object({
      fileId: idSchema,
      kind: z.literal('presentation'),
      entries: z.array(z.object({
        slideIndex: z.number().int().min(0).max(1_999),
        slideNumber: z.number().int().min(1).max(2_000),
        slideId: z.string().min(1).max(255).optional(),
        elementId: z.string().min(1).max(255).optional(),
        elementName: z.string().max(1_024).optional(),
        source: z.enum(['slide', 'notes']),
        text: z.string().max(32_768)
      })).max(500_000)
    })
  ])).max(100)
}).superRefine((value, context) => {
  const totalBytes = value.bufferOverrides.reduce(
    (total, override) => total + Buffer.byteLength(
      override.kind === 'text'
        ? override.content
        : JSON.stringify(override.kind === 'spreadsheet' ? override.cells : override.entries),
      'utf8'
    ),
    0
  )
  if (totalBytes > 64 * 1024 * 1024) {
    context.addIssue({
      code: 'custom',
      path: ['bufferOverrides'],
      message: 'Open search buffers are too large.'
    })
  }
})

export const saveDocumentSchema = z.object({
  fileId: idSchema,
  content: documentContentSchema,
  expectedRevision: fileRevisionSchema,
  force: z.boolean().optional()
})

export const createEntrySchema = z.object({
  projectId: idSchema,
  parentPath: relativePathSchema,
  name: z.string().trim().min(1).max(255),
  documentKind: z.enum(['markdown', 'html', 'docx', 'xlsx', 'pptx']).optional()
})

export const createStandaloneDocumentSchema = z.object({
  documentKind: z.enum(['markdown', 'html', 'docx', 'xlsx', 'pptx'])
})

export const renameEntrySchema = z.object({
  projectId: idSchema,
  path: relativePathSchema,
  newName: z.string().trim().min(1).max(255)
})

export const environmentStateSchema = z.object({
  openFileIds: z.array(idSchema).max(100),
  activeFileId: idSchema.optional()
})

const projectScopeModeSchema = z.enum(['all', 'selected'])
const projectDocumentKindSchema = z.enum(['markdown', 'html', 'docx', 'pdf', 'xlsx', 'pptx', 'video'])
const enabledDocumentKindsSchema = z
  .array(projectDocumentKindSchema)
  .min(1, 'Choose at least one document type.')
  .max(7)
  .refine((kinds) => new Set(kinds).size === kinds.length, 'Document types must be unique.')
const projectIncludePathsSchema = z.array(relativePathSchema).max(20_000)
const projectExcludePatternsSchema = z
  .array(z.string().trim().min(1).max(500).refine((value) => !value.includes('\0'), 'Pattern contains an invalid character'))
  .max(200)

export const projectImportSelectionSchema = z.object({
  token: idSchema,
  scopeMode: projectScopeModeSchema,
  includePaths: projectIncludePathsSchema,
  excludePatterns: projectExcludePatternsSchema,
  enabledDocumentKinds: enabledDocumentKindsSchema,
  groupName: z.string().trim().max(60).optional(),
  pinned: z.boolean()
}).refine((value) => value.scopeMode === 'all' || value.includePaths.length > 0, {
  message: 'Choose at least one folder or document for a selective project.'
})

export const updateProjectSchema = z.object({
  projectId: idSchema,
  scopeMode: projectScopeModeSchema,
  includePaths: projectIncludePathsSchema,
  excludePatterns: projectExcludePatternsSchema,
  enabledDocumentKinds: enabledDocumentKindsSchema,
  groupName: z.string().trim().max(60).optional(),
  pinned: z.boolean(),
  archived: z.boolean()
}).refine((value) => value.scopeMode === 'all' || value.includePaths.length > 0, {
  message: 'Choose at least one folder or document for a selective project.'
})

export const settingsSchema = z.object({
  theme: z.enum(['light', 'dark', 'system']),
  accent: z.enum(['indigo', 'blue', 'emerald', 'amber', 'rose']),
  themePreset: z.enum(THEME_PRESETS),
  sidebarWidth: z.number().int().min(248).max(420),
  sidebarCollapsed: z.boolean(),
  completedOnboardingVersion: z.number().int().min(0).max(1_000),
  readingFont: z.enum(READING_FONTS),
  readingFontSize: z.number().int().min(READING_FONT_SIZE_MIN).max(READING_FONT_SIZE_MAX),
  readingLineHeight: z.enum(READING_LINE_HEIGHTS),
  readingColumnWidth: z.enum(READING_COLUMN_WIDTHS),
  readingSurface: z.enum(READING_SURFACES),
  videoAutoPlayNext: z.boolean().default(true),
  videoHardwareAcceleration: z.boolean().default(true)
})

export const exportRequestSchema = z.object({
  fileId: idSchema,
  title: z.string().trim().min(1).max(255),
  content: documentContentSchema,
  format: z.enum(['pdf', 'docx'])
})

export const saveBinaryDocumentSchema = z.object({
  requestId: idSchema,
  fileId: idSchema,
  expectedRevision: fileRevisionSchema,
  byteLength: z.number().int().positive().max(512 * 1024 * 1024),
  force: z.boolean().optional(),
  saveAs: z.boolean().optional(),
  copy: z.boolean().optional()
})

export const externalUrlSchema = z
  .string()
  .url()
  .refine((value) => {
    const protocol = new URL(value).protocol
    return protocol === 'https:' || protocol === 'http:' || protocol === 'mailto:'
  }, 'Only HTTP(S) and mail links can be opened')

const videoBookmarkIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, 'Invalid bookmark identifier')

export const videoNotesQuerySchema = z.object({
  fileId: idSchema,
  preferredProjectId: idSchema.optional()
})

export const saveVideoBookmarkSchema = z.object({
  fileId: idSchema,
  preferredProjectId: idSchema.optional(),
  videoDuration: z.number().finite().nonnegative().max(86_400 * 14).optional(),
  bookmark: z.object({
    id: videoBookmarkIdSchema.optional(),
    startSeconds: z.number().finite().nonnegative().max(86_400 * 14),
    endSeconds: z.number().finite().nonnegative().max(86_400 * 14).optional(),
    title: z.string().max(240).refine((value) => !/[\0\r\n]/.test(value), 'Title must be a single line'),
    body: z.string().max(1_000_000).refine((value) => !value.includes('\0'), 'Note contains an invalid character'),
    color: z.enum(VIDEO_BOOKMARK_COLORS)
  }).refine(
    (bookmark) => bookmark.endSeconds === undefined || bookmark.endSeconds > bookmark.startSeconds,
    { message: 'End time must be after start time.', path: ['endSeconds'] }
  )
})

export const deleteVideoBookmarkSchema = z.object({
  fileId: idSchema,
  preferredProjectId: idSchema.optional(),
  bookmarkId: videoBookmarkIdSchema
})

export const captureVideoFrameSchema = z.object({
  fileId: idSchema,
  preferredProjectId: idSchema.optional(),
  timestampSeconds: z.number().finite().nonnegative().max(86_400 * 14),
  pngBase64: z.string()
    .min(16)
    .max(Math.ceil((MAX_VIDEO_FRAME_BYTES * 4) / 3) + 128)
})

export const saveVideoPlaybackStateSchema = z.object({
  fileId: idSchema,
  positionSeconds: z.number().finite().nonnegative().max(86_400 * 14),
  playbackRate: z.number().finite().min(0.25).max(4)
})

export const openSiblingVideoSchema = z.object({
  fileId: idSchema,
  siblingName: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine(
      (value) => value !== '.' && value !== '..' && !/[\\/\0]/.test(value),
      'Sibling filename must not contain path separators.'
    )
})

export const videoSetPlayingSchema = z.boolean()
