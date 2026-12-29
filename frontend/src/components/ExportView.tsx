import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HardDriveDownload,
  Loader2,
  Lock,
} from 'lucide-react'
import { useState } from 'react'
import { api } from '../api'
import type { AppConfig, BatchState, ExportResponse } from '../types'
import { FolderBrowserDialog } from './FolderBrowserDialog'

interface ExportViewProps {
  config: AppConfig
  state: BatchState
  onExportComplete: () => Promise<void>
}

export function ExportView({ config, state, onExportComplete }: ExportViewProps) {
  const [outputDir, setOutputDir] = useState<string>(state.batch.last_export_dir ?? '')
  const [jpegQuality, setJpegQuality] = useState<number>(config.export_defaults.jpeg_quality ?? 94)
  const [applyCrop, setApplyCrop] = useState<boolean>(config.export_defaults.apply_confirmed_crop ?? true)
  const [includePdf, setIncludePdf] = useState<boolean>(
    config.export_defaults.generate_contact_sheet_pdf ?? true,
  )
  const [includeCsv, setIncludeCsv] = useState<boolean>(
    config.export_defaults.generate_csv_manifest ?? true,
  )
  const [includeBackup, setIncludeBackup] = useState<boolean>(
    config.export_defaults.generate_project_backup_json ?? true,
  )
  const [includeFavorites, setIncludeFavorites] = useState<boolean>(true)

  const [folderPickerOpen, setFolderPickerOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [result, setResult] = useState<ExportResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  const presetLabel =
    config.print_presets.find((p) => p.id === state.batch.preset_id)?.label ?? state.batch.preset_id

  const warningsCount = state.photos.filter(
    (p) => p.status === 'print' && p.badges.some((b) => b.severity === 'warn'),
  ).length

  const handleRunExport = async (e: React.FormEvent) => {
    e.preventDefault()
    setExporting(true)
    setError(null)
    try {
      const res = await api.exportBatch(state.batch.id, {
        output_dir: outputDir.trim() || null,
        jpeg_quality: jpegQuality,
        apply_crop: applyCrop,
        include_contact_sheet: includePdf,
        include_csv_manifest: includeCsv,
        include_project_backup: includeBackup,
        include_favorites_archive: includeFavorites,
      })
      setResult(res)
      setOutputDir(res.export_dir)
      await onExportComplete()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 py-8 space-y-7">
      <header>
        <h1 className="font-editorial text-3xl font-normal">Export Your Print-Ready Set</h1>
        <p className="text-sm mt-1.5 leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
          Copies your approved Print Basket into a fresh local folder with sequential filenames (
          <code className="font-tech text-xs">001_YYYY-MM-DD_Event.jpg</code>), sRGB color profile, and 300 DPI
          metadata. Your original files are never touched.
        </p>
      </header>

      {/* Summary Strip */}
      <div
        className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-2xl p-4"
        style={{
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-hairline)',
        }}
      >
        <div>
          <div className="text-[11px] uppercase tracking-wider" style={{ color: 'var(--ink-muted)' }}>
            Prints Ready
          </div>
          <div className="font-editorial text-2xl mt-0.5">{state.stats.print_count}</div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider" style={{ color: 'var(--ink-muted)' }}>
            Target Format
          </div>
          <div className="font-editorial text-2xl mt-0.5">{presetLabel}</div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider" style={{ color: 'var(--ink-muted)' }}>
            Color & DPI
          </div>
          <div className="font-tech text-sm font-medium mt-1.5">sRGB · 300 DPI</div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider" style={{ color: 'var(--ink-muted)' }}>
            Quality Notices
          </div>
          <div
            className="text-xs font-medium mt-1.5"
            style={{ color: warningsCount > 0 ? 'var(--accent-maybe)' : 'var(--accent-print)' }}
          >
            {warningsCount === 0
              ? 'All frames crisp & high-DPI'
              : `${warningsCount} frame${warningsCount === 1 ? '' : 's'} with DPI/blur note`}
          </div>
        </div>
      </div>

      {/* Export Form */}
      <form
        onSubmit={(e) => void handleRunExport(e)}
        className="photo-mat rounded-2xl p-5 sm:p-7 space-y-6"
        style={{ backgroundColor: 'var(--bg-surface)' }}
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="export-dir-input" className="text-sm font-semibold">
              Destination Folder
            </label>
            <button
              type="button"
              onClick={() => setFolderPickerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-terra-soft)',
                color: 'var(--accent-terra)',
              }}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Browse…
            </button>
          </div>
          <input
            id="export-dir-input"
            type="text"
            value={outputDir}
            onChange={(e) => setOutputDir(e.target.value)}
            placeholder={`Leave blank to create timestamped folder inside ${config.paths.default_exports_dir}`}
            className="w-full rounded-lg px-3 py-2 text-xs font-tech focus:outline-none"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--ink-primary)',
            }}
          />
          <p className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            <Lock className="h-3 w-3" />
            Safety guard active: Memory Machine refuses to write inside your original photo folders.
          </p>
        </div>

        {/* JPEG Quality Slider */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="jpeg-quality-range" className="text-sm font-semibold">
              sRGB JPEG Quality
            </label>
            <span className="font-tech font-medium">{jpegQuality}% (4:4:4 archival subsampling)</span>
          </div>
          <input
            id="jpeg-quality-range"
            type="range"
            min={88}
            max={98}
            value={jpegQuality}
            onChange={(e) => setJpegQuality(Number(e.target.value))}
            className="w-full"
          />
        </div>

        {/* Checkboxes */}
        <div
          className="grid sm:grid-cols-2 gap-3 rounded-xl p-4 text-xs"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            border: '1px solid var(--border-hairline)',
          }}
        >
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={applyCrop}
              onChange={(e) => setApplyCrop(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <strong className="block font-semibold">Apply Confirmed Print Crops</strong>
              <span style={{ color: 'var(--ink-secondary)' }}>
                Trims each copy to your chosen aspect ratio & repositioned crop center.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={includePdf}
              onChange={(e) => setIncludePdf(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <strong className="block font-semibold">Printable PDF Contact Sheet</strong>
              <span style={{ color: 'var(--ink-secondary)' }}>
                Proof grid with sequence numbers, dates, and your memory notes.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={includeCsv}
              onChange={(e) => setIncludeCsv(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <strong className="block font-semibold">CSV Print Manifest</strong>
              <span style={{ color: 'var(--ink-secondary)' }}>
                Spreadsheet mapping each sequential JPEG back to its original file & note.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={includeBackup}
              onChange={(e) => {
                setIncludeBackup(e.target.checked)
                setIncludeFavorites(e.target.checked)
              }}
              className="mt-0.5"
            />
            <span>
              <strong className="block font-semibold">Favorites Archive & JSON Project Backup</strong>
              <span style={{ color: 'var(--ink-secondary)' }}>
                Saves your starred Favorites list and full curation state to revisit years later.
              </span>
            </span>
          </label>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl px-4 py-3 text-xs font-medium"
            style={{ backgroundColor: 'var(--accent-warn-soft)', color: 'var(--accent-warn)' }}
          >
            {error}
          </div>
        )}

        <div className="flex items-center justify-end">
          <button
            id="run-export-btn"
            type="submit"
            disabled={exporting || state.stats.print_count === 0}
            className="inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold disabled:opacity-50 cursor-pointer"
            style={{ backgroundColor: 'var(--accent-print)', color: '#ffffff' }}
          >
            {exporting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Rendering 300-DPI sRGB JPEGs & Contact Sheet…
              </>
            ) : (
              <>
                <HardDriveDownload className="h-4 w-4" />
                Export {state.stats.print_count} Print-Ready Photos
              </>
            )}
          </button>
        </div>
      </form>

      {/* Export Result Proof Card */}
      {result && (
        <section
          id="export-complete-summary"
          className="photo-mat rounded-2xl p-5 sm:p-6 space-y-5"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1.5px solid var(--accent-print)',
          }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="h-5 w-5 shrink-0 mt-0.5" style={{ color: 'var(--accent-print)' }} />
              <div>
                <h2 className="font-editorial text-2xl">
                  {result.exported_count} Print-Ready JPEGs Exported
                </h2>
                <p className="font-tech text-xs mt-1 break-all" style={{ color: 'var(--ink-secondary)' }}>
                  Saved to: {result.export_dir}
                </p>
              </div>
            </div>

            {/* Direct Download / Open Links for Companion Artifacts */}
            <div className="flex flex-wrap gap-2">
              {result.artifacts.contact_sheet_pdf && (
                <a
                  id="download-contact-sheet-link"
                  href={`/api/batches/${state.batch.id}/export/file?filename=Contact_Sheet.pdf`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--accent-terra)',
                    color: '#ffffff',
                  }}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Open PDF Contact Sheet
                </a>
              )}

              {result.artifacts.csv_manifest && (
                <a
                  href={`/api/batches/${state.batch.id}/export/file?filename=Print_Manifest.csv`}
                  download="Print_Manifest.csv"
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--bg-mat)',
                    border: '1px solid var(--border-hairline)',
                    color: 'var(--ink-primary)',
                  }}
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  CSV Manifest
                </a>
              )}

              {result.artifacts.project_backup_json && (
                <a
                  href={`/api/batches/${state.batch.id}/export/file?filename=Project_Backup.json`}
                  download="Project_Backup.json"
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--bg-mat)',
                    border: '1px solid var(--border-hairline)',
                    color: 'var(--ink-primary)',
                  }}
                >
                  <Download className="h-3.5 w-3.5" />
                  JSON Backup
                </a>
              )}
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto rounded-xl border" style={{ borderColor: 'var(--border-hairline)' }}>
            <table className="w-full text-left text-xs border-collapse">
              <thead style={{ backgroundColor: 'var(--bg-mat)', color: 'var(--ink-secondary)' }}>
                <tr>
                  <th className="py-2 px-3 font-medium">#</th>
                  <th className="py-2 px-3 font-medium">Exported Filename</th>
                  <th className="py-2 px-3 font-medium">Size & DPI</th>
                  <th className="py-2 px-3 font-medium">Memory Note</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((item) => (
                  <tr
                    key={item.export_filename}
                    className="border-t"
                    style={{ borderColor: 'var(--border-hairline)' }}
                  >
                    <td className="py-2 px-3 font-tech">{item.seq_str}</td>
                    <td className="py-2 px-3 font-tech font-medium">{item.export_filename}</td>
                    <td className="py-2 px-3 font-tech" style={{ color: 'var(--ink-secondary)' }}>
                      {item.preset_label} · {item.output_width}×{item.output_height} ({item.effective_dpi} DPI)
                    </td>
                    <td className="py-2 px-3 italic" style={{ color: 'var(--ink-secondary)' }}>
                      {item.caption || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <FolderBrowserDialog
        open={folderPickerOpen}
        initialPath={outputDir || config.paths.default_exports_dir}
        title="Choose Destination Folder for Exported Prints"
        onSelect={(selected) => setOutputDir(selected)}
        onClose={() => setFolderPickerOpen(false)}
      />
    </div>
  )
}
