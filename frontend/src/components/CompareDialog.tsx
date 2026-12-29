import { Check, RotateCcw, Sparkles, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { PhotoItem } from '../types'

interface CompareDialogProps {
  open: boolean
  candidates: PhotoItem[]
  activePhotoId: string
  onPickAndPrint: (photoId: string) => Promise<void>
  onMakePrimaryOnly: (photoId: string) => Promise<void>
  onClose: () => void
}

export function CompareDialog({
  open,
  candidates,
  activePhotoId,
  onPickAndPrint,
  onMakePrimaryOnly,
  onClose,
}: CompareDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const titleId = useId()
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const dragStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 })

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      setZoom(1)
      setPan({ x: 0, y: 0 })
      if (!dialog.open) {
        dialog.showModal()
      }
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open])

  // Fallback for browsers without native `closedby="any"` support per Modern Web Guidance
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
      if (!inside) dialog.close()
    }
    dialog.addEventListener('click', handleBackdropClick)
    return () => dialog.removeEventListener('click', handleBackdropClick)
  }, [])

  const sharpestId =
    candidates.length > 0
      ? [...candidates].sort((a, b) => b.sharpness - a.sharpness)[0].id
      : null

  const adjustZoom = (delta: number) => {
    setZoom((prev) => {
      const next = Math.max(1, Math.min(4, Number((prev + delta).toFixed(2))))
      if (next === 1) setPan({ x: 0, y: 0 })
      return next
    })
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (zoom <= 1) {
      adjustZoom(1)
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging(true)
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || zoom <= 1) return
    const dx = e.clientX - dragStartRef.current.x
    const dy = e.clientY - dragStartRef.current.y
    const limit = (zoom - 1) * 220
    setPan({
      x: Math.max(-limit, Math.min(limit, dragStartRef.current.panX + dx)),
      y: Math.max(-limit, Math.min(limit, dragStartRef.current.panY + dy)),
    })
  }

  const handlePointerUp = () => {
    setDragging(false)
  }

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    adjustZoom(e.deltaY < 0 ? 0.35 : -0.35)
  }

  const sameStack =
    candidates.length > 1 && candidates.every((c) => c.stack_id === candidates[0].stack_id)

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="w-[94vw] max-w-6xl rounded-2xl overflow-hidden"
    >
      <div className="flex flex-col h-[88vh]">
        {/* Header & Synced Zoom Controls */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b"
          style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
        >
          <div>
            <h1 id={titleId} className="font-editorial text-xl font-medium">
              {sameStack
                ? `Burst / Similar Stack (${candidates.length} frames)`
                : `Side-by-Side Loupe (${candidates.length} nearby frames)`}
            </h1>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Scroll or click any photo to zoom — drag to pan all frames together in lockstep.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div
              className="inline-flex items-center gap-1 rounded-lg p-1 text-xs"
              style={{
                backgroundColor: 'var(--bg-mat)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <button
                type="button"
                onClick={() => adjustZoom(-0.5)}
                disabled={zoom <= 1}
                aria-label="Zoom out"
                className="rounded p-1 disabled:opacity-40 cursor-pointer"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="font-tech px-2 text-xs">{zoom.toFixed(1)}×</span>
              <button
                type="button"
                onClick={() => adjustZoom(0.5)}
                disabled={zoom >= 4}
                aria-label="Zoom in"
                className="rounded p-1 disabled:opacity-40 cursor-pointer"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              {zoom > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1)
                    setPan({ x: 0, y: 0 })
                  }}
                  aria-label="Reset zoom"
                  className="rounded px-1.5 py-0.5 text-[11px] cursor-pointer"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              {...({ autofocus: '' } as Record<string, string>)}
              onClick={() => dialogRef.current?.close()}
              aria-label="Close comparison"
              className="rounded-lg p-2 cursor-pointer"
              style={{ backgroundColor: 'var(--bg-mat)', color: 'var(--ink-secondary)' }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Synchronized Side-by-Side Frames */}
        <div
          className={`flex-1 grid gap-3 p-4 overflow-y-auto ${
            candidates.length <= 2
              ? 'grid-cols-1 md:grid-cols-2'
              : 'grid-cols-1 md:grid-cols-3'
          }`}
          style={{ backgroundColor: 'var(--bg-canvas)' }}
        >
          {candidates.map((item) => {
            const isSharpest = item.id === sharpestId
            const isCurrent = item.id === activePhotoId
            return (
              <div
                key={item.id}
                className="flex flex-col rounded-xl overflow-hidden"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  border: isCurrent
                    ? '1.5px solid var(--accent-terra)'
                    : '1px solid var(--border-hairline)',
                }}
              >
                {/* Synchronized viewport */}
                <div
                  onWheel={handleWheel}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  className={`relative flex-1 min-h-[240px] flex items-center justify-center overflow-hidden select-none ${
                    zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
                  }`}
                  style={{ backgroundColor: 'var(--bg-mat)' }}
                >
                  <img
                    src={item.preview_url}
                    alt={item.display_filename}
                    draggable={false}
                    className="max-h-full max-w-full object-contain transition-transform duration-75"
                    style={{
                      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                      transformOrigin: 'center center',
                    }}
                  />

                  <div className="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5 pointer-events-none">
                    {isSharpest && (
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold shadow-sm"
                        style={{
                          backgroundColor: 'var(--accent-print-soft)',
                          color: 'var(--accent-print)',
                        }}
                      >
                        <Sparkles className="h-3 w-3" />
                        Sharpest ({Math.round(item.sharpness)})
                      </span>
                    )}
                    {!isSharpest && (
                      <span
                        className="font-tech rounded-full px-2 py-0.5 text-[11px]"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          color: 'var(--ink-secondary)',
                        }}
                      >
                        Sharpness {Math.round(item.sharpness)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Metadata & Pick Action */}
                <div className="p-3.5 flex items-center justify-between gap-2 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                  <div className="min-w-0">
                    <div className="font-tech text-xs font-medium truncate">{item.display_filename}</div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--ink-muted)' }}>
                      {item.width}×{item.height} ({item.crop_metrics.effective_dpi} DPI) ·{' '}
                      {item.captured_at.slice(11, 19)}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {sameStack && !item.is_stack_primary && (
                      <button
                        type="button"
                        onClick={() => void onMakePrimaryOnly(item.id)}
                        className="rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-mat)',
                          border: '1px solid var(--border-hairline)',
                        }}
                      >
                        Lead Stack
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        void onPickAndPrint(item.id)
                        dialogRef.current?.close()
                      }}
                      className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer"
                      style={{
                        backgroundColor:
                          item.status === 'print' ? 'var(--accent-print)' : 'var(--accent-terra)',
                        color: '#ffffff',
                      }}
                    >
                      <Check className="h-3.5 w-3.5" />
                      {item.status === 'print' ? 'In Basket' : 'Pick & Print'}
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </dialog>
  )
}
