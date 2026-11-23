// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import electronViteConfig from '../../electron.vite.config'
import { sidebarClasses } from '@renderer/lib/ui-styles'

describe('PDF.js vendor CSS isolation and sidebar theming', () => {
  it('scopes pdfjs-dist/web/pdf_viewer.css inside @scope (.liresearch-pdf-viewer-host) without global leaks', async () => {
    const plugins = (electronViteConfig as {
      renderer?: { plugins?: Array<{ name?: string; transform?: (code: string, id: string) => { code: string } | null }> }
    }).renderer?.plugins ?? []
    const scopePlugin = plugins.find((plugin) => plugin?.name === 'liresearch-scope-pdfjs-css')
    expect(scopePlugin?.transform).toBeTypeOf('function')

    const pdfViewerCssPath = resolve('node_modules/pdfjs-dist/web/pdf_viewer.css')
    const rawCss = await readFile(pdfViewerCssPath, 'utf8')
    const transformed = scopePlugin!.transform!(rawCss, pdfViewerCssPath)
    expect(transformed).not.toBeNull()

    const scopedCss = transformed!.code
    expect(scopedCss.startsWith('@scope (.liresearch-pdf-viewer-host) {')).toBe(true)
    expect(/(^|[}\s]):root\b/.test(scopedCss)).toBe(false)
    expect(/color-scheme:\s*light\s+dark/.test(scopedCss)).toBe(false)

    // Ensure every rule remains inside the single outer @scope block.
    let depth = 0
    let topLevelClosingsBeforeEnd = 0
    const trimmed = scopedCss.trimEnd()
    for (let i = 0; i < trimmed.length; i += 1) {
      if (trimmed[i] === '{') depth += 1
      else if (trimmed[i] === '}') {
        depth -= 1
        if (depth === 0 && i < trimmed.length - 1) topLevelClosingsBeforeEnd += 1
      }
    }
    expect(depth).toBe(0)
    expect(topLevelClosingsBeforeEnd).toBe(0)
  })

  it('uses the namespaced --app-sidebar-width and theme CSS variables on the sidebar', () => {
    expect(sidebarClasses).toContain('w-(--app-sidebar-width)')
    expect(sidebarClasses).not.toContain('w-(--sidebar-width)')
    expect(sidebarClasses).toContain('var(--surface)')
    expect(sidebarClasses).toContain('var(--bg)')
    expect(sidebarClasses).not.toMatch(/#[0-9a-f]{3,8}/i)
  })
})
