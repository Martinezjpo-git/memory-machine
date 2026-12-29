import { Moon, Sun } from 'lucide-react'
import { useEffect, useState } from 'react'

type EffectiveScheme = 'light' | 'dark'

function getSystemScheme(): EffectiveScheme {
  if (typeof window === 'undefined') return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function getStoredOverride(): EffectiveScheme | null {
  try {
    const val = localStorage.getItem('color-scheme')
    if (val === 'light' || val === 'dark') return val
  } catch {
    // ignore storage errors
  }
  return null
}

function applyMetaColorScheme(value: 'light' | 'dark' | 'light dark') {
  if (typeof document === 'undefined') return
  const meta = document.querySelector('meta[name="color-scheme"]')
  if (meta) {
    meta.setAttribute('content', value)
  }
}

export function ThemeToggle() {
  const [renderedScheme, setRenderedScheme] = useState<EffectiveScheme>(() => {
    return getStoredOverride() ?? getSystemScheme()
  })

  useEffect(() => {
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const sync = () => {
      const stored = getStoredOverride()
      setRenderedScheme(stored ?? (mql.matches ? 'dark' : 'light'))
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'color-scheme') {
        const stored = getStoredOverride()
        applyMetaColorScheme(stored ?? 'light dark')
        sync()
      }
    }
    mql.addEventListener('change', sync)
    window.addEventListener('storage', onStorage)
    return () => {
      mql.removeEventListener('change', sync)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const handleToggle = () => {
    // Two-state toggle per Modern Web Guidance: flip currently rendered scheme,
    // and clear localStorage when the target matches the OS preference so system tracking resumes.
    const current = getStoredOverride() ?? getSystemScheme()
    const target: EffectiveScheme = current === 'dark' ? 'light' : 'dark'
    const sys = getSystemScheme()

    try {
      if (target === sys) {
        localStorage.removeItem('color-scheme')
        applyMetaColorScheme('light dark')
      } else {
        localStorage.setItem('color-scheme', target)
        applyMetaColorScheme(target)
      }
    } catch {
      applyMetaColorScheme(target)
    }
    setRenderedScheme(target)
  }

  return (
    <button
      id="theme-scheme-toggle"
      type="button"
      onClick={handleToggle}
      title={renderedScheme === 'dark' ? 'Switch to warm paper light theme' : 'Switch to darkroom charcoal theme'}
      aria-label={renderedScheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer"
      style={{
        backgroundColor: 'var(--bg-mat)',
        border: '1px solid var(--border-hairline)',
        color: 'var(--ink-secondary)',
      }}
    >
      {renderedScheme === 'dark' ? (
        <>
          <Sun className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Paper Light</span>
        </>
      ) : (
        <>
          <Moon className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Darkroom</span>
        </>
      )}
    </button>
  )
}
