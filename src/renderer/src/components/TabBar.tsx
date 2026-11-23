import { useCallback, useEffect, useRef, useState } from 'react'
import { PanelLeftOpen, X } from 'lucide-react'
import { cn } from '@renderer/lib/cn'
import {
  documentTabClasses,
  tabBarClasses,
  tabCloseClasses,
  tabNameClasses,
  tabStateClasses
} from '@renderer/lib/ui-styles'
import { isDocumentDirty, useAppStore } from '@renderer/store/app-store'
import { DocumentKindIcon } from './DocumentKindIcon'

interface TabSummary {
  id: string
  name: string
  fullPath: string
  documentKind: Parameters<typeof DocumentKindIcon>[0]['kind']
  status: string
  dirty: boolean
}

let priorTabs: TabSummary[] = []

function selectTabs(state: ReturnType<typeof useAppStore.getState>): TabSummary[] {
  const next = state.documents.map((document) => ({
    id: document.id,
    name: document.name,
    fullPath: document.fullPath,
    documentKind: document.documentKind,
    status: document.status,
    dirty: isDocumentDirty(document)
  }))
  if (
    next.length === priorTabs.length &&
    next.every((tab, index) => {
      const prior = priorTabs[index]
      return prior && Object.keys(tab).every((key) => (
        tab[key as keyof TabSummary] === prior[key as keyof TabSummary]
      ))
    })
  ) return priorTabs
  priorTabs = next
  return next
}

interface TabBarProps {
  sidebarCollapsed?: boolean
  onOpenSidebar?(): void
}

export function TabBar({
  sidebarCollapsed = false,
  onOpenSidebar
}: TabBarProps): React.JSX.Element | null {
  const documents = useAppStore(selectTabs)
  const activeFileId = useAppStore((state) => state.activeFileId)
  const setActiveFileId = useAppStore((state) => state.setActiveFileId)
  const closeDocument = useAppStore((state) => state.closeDocument)
  const reorderDocument = useAppStore((state) => state.reorderDocument)
  const tabs = useRef(new Map<string, HTMLButtonElement>())
  const scrollRef = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState({ left: false, right: false })

  const updateOverflow = useCallback((): void => {
    const scroller = scrollRef.current
    if (!scroller) return
    const nextLeft = scroller.scrollLeft > 4
    const nextRight = scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 4
    setOverflow((current) =>
      current.left === nextLeft && current.right === nextRight
        ? current
        : { left: nextLeft, right: nextRight }
    )
  }, [])

  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    updateOverflow()
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(updateOverflow)
    observer?.observe(scroller)
    return () => observer?.disconnect()
  }, [documents.length, updateOverflow])

  useEffect(() => {
    if (!activeFileId) return
    const tab = tabs.current.get(activeFileId)
    if (!tab || typeof tab.scrollIntoView !== 'function') return
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    tab.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      behavior: reduceMotion ? 'auto' : 'smooth'
    })
  }, [activeFileId, documents.length])

  const hasTabs = documents.length > 0

  if (!hasTabs && !onOpenSidebar) return null

  return (
    <div
      className={cn(
        'flex h-[37px] min-w-0 shrink-0 items-stretch border-b border-border bg-surface',
        !hasTabs && !sidebarCollapsed && 'hidden max-[959px]:flex'
      )}
    >
      {onOpenSidebar && (
        <button
          type="button"
          className={cn(
            'sidebar-launcher hidden h-full w-[38px] shrink-0 place-items-center border-0 border-r border-border bg-surface p-0 text-foreground-soft transition-[transform,background-color,color] duration-[140ms] ease-fluid-out active:scale-[.96] hover:bg-surface-hover hover:text-foreground max-[959px]:grid',
            sidebarCollapsed && 'grid'
          )}
          onClick={onOpenSidebar}
          aria-label="Show sidebar"
          title="Show sidebar"
        >
          <PanelLeftOpen size={16} />
        </button>
      )}

      {hasTabs && (
        <div className="relative min-w-0 flex-1 overflow-hidden">
          {overflow.left && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 z-10 w-6 bg-gradient-to-r from-surface to-transparent"
            />
          )}
          {overflow.right && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 z-10 w-6 bg-gradient-to-l from-surface to-transparent"
            />
          )}
          <div
            ref={scrollRef}
            onScroll={updateOverflow}
            className={tabBarClasses}
            role="tablist"
            aria-label="Open documents"
          >
            {documents.map((document) => {
              const active = activeFileId === document.id
              return (
                <div
                  key={document.id}
                  role="presentation"
                  className={documentTabClasses(active)}
                  draggable
                  onAuxClick={(event) => {
                    if (event.button === 1) {
                      event.preventDefault()
                      void closeDocument(document.id)
                    }
                  }}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('text/liresearch-tab', document.id)
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault()
                    const source = event.dataTransfer.getData('text/liresearch-tab')
                    if (source) reorderDocument(source, document.id)
                  }}
                  title={document.fullPath}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    tabIndex={active ? 0 : -1}
                    ref={(element) => {
                      if (element) tabs.current.set(document.id, element)
                      else tabs.current.delete(document.id)
                    }}
                    className="col-span-3 grid h-full min-w-0 grid-cols-subgrid items-center gap-[6px] border-0 bg-transparent p-0 text-inherit"
                    onClick={() => void setActiveFileId(document.id)}
                    onKeyDown={(event) => {
                      const index = documents.findIndex((candidate) => candidate.id === document.id)
                      let targetIndex: number | undefined
                      if (event.key === 'ArrowLeft') targetIndex = Math.max(0, index - 1)
                      if (event.key === 'ArrowRight') targetIndex = Math.min(documents.length - 1, index + 1)
                      if (event.key === 'Home') targetIndex = 0
                      if (event.key === 'End') targetIndex = documents.length - 1
                      const target = targetIndex === undefined ? undefined : documents[targetIndex]
                      if (!target) return
                      event.preventDefault()
                      void setActiveFileId(target.id)
                      tabs.current.get(target.id)?.focus()
                    }}
                  >
                    <DocumentKindIcon kind={document.documentKind} />
                    <span className={tabNameClasses}>{document.name}</span>
                    <span className={tabStateClasses(document.status)} aria-label={document.status}>
                      {document.dirty ? '•' : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={tabCloseClasses(active)}
                    aria-label={`Close ${document.name}`}
                    onClick={(event) => {
                      event.stopPropagation()
                      void closeDocument(document.id)
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
