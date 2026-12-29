import { ArrowUp, Check, Folder, HardDrive, Image as ImageIcon, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { api } from '../api'
import type { DirectoryBrowseResponse } from '../types'

interface FolderBrowserDialogProps {
  open: boolean
  initialPath?: string
  title?: string
  onSelect: (selectedPath: string) => void
  onClose: () => void
}

export function FolderBrowserDialog({
  open,
  initialPath,
  title = 'Choose a Local Folder',
  onSelect,
  onClose,
}: FolderBrowserDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const titleId = useId()
  const [browseData, setBrowseData] = useState<DirectoryBrowseResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadDirectory = async (path?: string) => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.browseFs(path)
      setBrowseData(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read folder')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (open) {
      if (!dialog.open) {
        dialog.showModal()
      }
      void loadDirectory(initialPath)
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open, initialPath])

  // Fallback for browsers without native dialog `closedby="any"` support per Modern Web Guidance
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return

    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target !== dialog) return
      const rect = dialog.getBoundingClientRect()
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width
      if (!inside) {
        dialog.close()
      }
    }
    dialog.addEventListener('click', handleBackdropClick)
    return () => dialog.removeEventListener('click', handleBackdropClick)
  }, [])

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="w-full max-w-2xl rounded-2xl overflow-hidden"
    >
      <div className="flex flex-col max-h-[82vh]">
        <div
          className="flex items-center justify-between px-5 py-4 border-b"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div>
            <h1 id={titleId} className="font-editorial text-xl font-medium">
              {title}
            </h1>
            <p className="text-xs mt-0.5" style={{ color: 'var(--ink-secondary)' }}>
              Read-only access — your files stay untouched on disk.
            </p>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close folder browser"
            className="rounded-lg p-1.5 transition-colors cursor-pointer"
            style={{ color: 'var(--ink-secondary)', backgroundColor: 'var(--bg-mat)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {browseData && (
          <div
            className="flex flex-wrap items-center gap-1.5 px-5 py-2.5 border-b text-xs"
            style={{
              backgroundColor: 'var(--bg-mat)',
              borderColor: 'var(--border-hairline)',
            }}
          >
            {browseData.roots.map((root) => (
              <button
                key={root.path}
                type="button"
                onClick={() => void loadDirectory(root.path)}
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer"
                style={{
                  backgroundColor:
                    browseData.current_path === root.path ? 'var(--accent-terra-soft)' : 'var(--bg-surface)',
                  color: browseData.current_path === root.path ? 'var(--accent-terra)' : 'var(--ink-primary)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <HardDrive className="h-3 w-3" />
                {root.label}
              </button>
            ))}
          </div>
        )}

        <div className="px-5 py-3 flex items-center justify-between gap-2 border-b" style={{ borderColor: 'var(--border-hairline)' }}>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] uppercase tracking-wider" style={{ color: 'var(--ink-muted)' }}>
              Current location
            </div>
            <div className="font-tech text-xs truncate mt-0.5" title={browseData?.current_path}>
              {browseData?.current_path ?? 'Loading…'}
            </div>
          </div>
          {browseData && browseData.direct_photo_count > 0 && (
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium shrink-0"
              style={{
                backgroundColor: 'var(--accent-print-soft)',
                color: 'var(--accent-print)',
              }}
            >
              <ImageIcon className="h-3 w-3" />
              {browseData.direct_photo_count} photos here
            </span>
          )}
          {browseData?.parent_path && (
            <button
              type="button"
              onClick={() => void loadDirectory(browseData.parent_path!)}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium shrink-0 cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-mat)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--ink-primary)',
              }}
            >
              <ArrowUp className="h-3.5 w-3.5" />
              Up
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-2 min-h-[240px]">
          {error && (
            <div
              className="m-2 rounded-lg px-3 py-2 text-xs"
              style={{ backgroundColor: 'var(--accent-warn-soft)', color: 'var(--accent-warn)' }}
            >
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-sm" style={{ color: 'var(--ink-muted)' }}>
              Reading local folders…
            </div>
          ) : browseData && browseData.directories.length === 0 ? (
            <div className="py-12 text-center text-sm" style={{ color: 'var(--ink-muted)' }}>
              No subfolders inside this directory. You can choose this folder directly below.
            </div>
          ) : (
            <ul className="space-y-0.5">
              {browseData?.directories.map((dir) => (
                <li key={dir.path}>
                  <button
                    type="button"
                    onClick={() => void loadDirectory(dir.path)}
                    className="w-full flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:opacity-90 cursor-pointer"
                    style={{
                      backgroundColor: 'transparent',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.backgroundColor = 'var(--bg-mat)'
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = 'transparent'
                    }}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Folder className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-terra)' }} />
                      <span className="truncate font-medium">{dir.name}</span>
                    </span>
                    {dir.direct_photos > 0 && (
                      <span
                        className="font-tech text-[11px] rounded-full px-2 py-0.5 shrink-0"
                        style={{
                          backgroundColor: 'var(--bg-mat)',
                          color: 'var(--ink-secondary)',
                          border: '1px solid var(--border-hairline)',
                        }}
                      >
                        {dir.direct_photos} photos
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div
          className="flex items-center justify-end gap-2.5 px-5 py-3.5 border-t"
          style={{
            borderColor: 'var(--border-hairline)',
            backgroundColor: 'var(--bg-mat)',
          }}
        >
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="rounded-lg px-3.5 py-2 text-xs font-medium cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--ink-secondary)',
            }}
          >
            Cancel
          </button>
          <button
            id="confirm-folder-select-btn"
            type="button"
            disabled={!browseData}
            {...({ autofocus: '' } as Record<string, string>)}
            onClick={() => {
              if (browseData) {
                onSelect(browseData.current_path)
                dialogRef.current?.close()
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--accent-terra)',
              color: '#fff',
            }}
          >
            <Check className="h-3.5 w-3.5" />
            Choose This Folder
          </button>
        </div>
      </div>
    </dialog>
  )
}
