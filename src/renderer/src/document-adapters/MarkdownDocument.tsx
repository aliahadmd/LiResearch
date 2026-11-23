import { lazy, Suspense, useDeferredValue, useRef } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { MarkdownPreview } from '@renderer/components/MarkdownPreview'
import { useContainerSize } from '@renderer/hooks/use-container-size'
import { useEffectiveDarkMode } from '@renderer/hooks/use-effective-dark-mode'
import { useMediaQuery } from '@renderer/hooks/use-media-query'
import { COMPACT_WORKSPACE_QUERY } from '@renderer/lib/breakpoints'
import { cn } from '@renderer/lib/cn'
import { useAppStore } from '@renderer/store/app-store'
import type { DocumentAdapterProps } from './registry'

const MarkdownEditor = lazy(() => import('@renderer/components/MarkdownEditor').then((module) => ({
  default: module.MarkdownEditor
})))

const MARKDOWN_SPLIT_MIN_WIDTH = 760

export function MarkdownDocument({ document }: DocumentAdapterProps): React.JSX.Element {
  const editing = useAppStore((state) => state.editing)
  const mobilePane = useAppStore((state) => state.mobilePane)
  const setMobilePane = useAppStore((state) => state.setMobilePane)
  const dark = useEffectiveDarkMode()
  const viewportCompact = useMediaQuery(COMPACT_WORKSPACE_QUERY)
  const rootRef = useRef<HTMLDivElement>(null)
  const { width: containerWidth } = useContainerSize(rootRef)
  const compact = containerWidth > 0 ? containerWidth < MARKDOWN_SPLIT_MIN_WIDTH : viewportCompact
  const content = document.documentKind === 'markdown' ? document.content : ''
  const deferredContent = useDeferredValue(content)

  if (document.documentKind !== 'markdown') return <div />
  const previewDocument = deferredContent === document.content
    ? document
    : { ...document, content: deferredContent }
  const editor = (
    <Suspense fallback={<div className="h-full min-h-0 bg-surface" aria-label="Loading Markdown editor" />}>
      <MarkdownEditor document={document} dark={dark} />
    </Suspense>
  )
  const preview = (
    <MarkdownPreview
      document={previewDocument}
      sourceNavigationReady={deferredContent === document.content}
    />
  )

  return (
    <div
      ref={rootRef}
      className={cn(
        'relative grid h-full min-h-0 min-w-0 [container-type:inline-size]',
        editing && compact && 'grid-rows-[35px_minmax(0,1fr)]'
      )}
    >
      {editing && compact && (
        <div className="compact-pane-switch flex items-center justify-center gap-0.5 border-b border-border bg-surface" role="tablist" aria-label="Document view">
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'editor'}
            className={cn(
              'h-[25px] rounded-md border-0 bg-transparent px-[14px] text-[11px] font-semibold text-foreground-muted transition-[transform,background-color,color] duration-[140ms] ease-fluid-out active:scale-[.97] hover:text-foreground',
              mobilePane === 'editor' && 'bg-surface-elevated text-foreground shadow-[0_1px_4px_rgb(0_0_0/.08)]'
            )}
            onClick={() => setMobilePane('editor')}
          >
            Editor
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'preview'}
            className={cn(
              'h-[25px] rounded-md border-0 bg-transparent px-[14px] text-[11px] font-semibold text-foreground-muted transition-[transform,background-color,color] duration-[140ms] ease-fluid-out active:scale-[.97] hover:text-foreground',
              mobilePane === 'preview' && 'bg-surface-elevated text-foreground shadow-[0_1px_4px_rgb(0_0_0/.08)]'
            )}
            onClick={() => setMobilePane('preview')}
          >
            Preview
          </button>
        </div>
      )}

      <div className="h-full min-h-0 min-w-0">
        {editing ? (
          compact ? (
            mobilePane === 'editor' ? editor : preview
          ) : (
            <PanelGroup direction="horizontal" autoSaveId="liresearch-markdown-split">
              <Panel defaultSize={44} minSize={28} maxSize={70}>{editor}</Panel>
              <PanelResizeHandle className="relative w-px bg-border after:absolute after:inset-y-0 after:left-0 after:z-[2] after:w-[7px] after:content-[''] data-[resize-handle-active]:bg-accent" />
              <Panel defaultSize={56} minSize={30}>{preview}</Panel>
            </PanelGroup>
          )
        ) : preview}
      </div>
    </div>
  )
}
