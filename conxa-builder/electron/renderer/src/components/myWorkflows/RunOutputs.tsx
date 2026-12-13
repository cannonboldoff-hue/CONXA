import { runOutputs } from '@/api/myWorkflowsApi'
import { Button } from '@/components/ui/button'
import { outputCsv, outputLabel, outputRows, plainValue, repeatsLabel } from '@/lib/runLog'

/** Hands the table to the person as a file their spreadsheet opens (the browser's own save, no path to find). */
function saveCsv(name: string, rows: Record<string, unknown>[]) {
  const url = URL.createObjectURL(new Blob(['\ufeff' + outputCsv(rows)], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'table'}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** What a run read off the page: a value as a line, a table or list as a table. Nothing when it read nothing. */
export function RunOutputs({ message }: { message: string }) {
  return <OutputsView outputs={runOutputs(message)} />
}

export function OutputsView({ outputs }: { outputs: { name: string; value: unknown }[] }) {
  if (!outputs.length) return null
  return (
    <div className="mt-2 space-y-2">
      {outputs.map(({ name, value }) => {
        const rows = outputRows(value)
        if (!rows) {
          const shown = plainValue(value)
          const same = repeatsLabel(shown, name)   // "Forecast for: Forecast for" reads once
          return (
            <p key={name} className="break-words text-sm text-[var(--text-primary)]">
              {!same && <span className="text-[var(--text-secondary)]">{outputLabel(name)}: </span>}
              {shown}
              {/* A long block is offered to take away, not only to read (T-UX-02). */}
              {shown.length > 200 && (
                <Button type="button" variant="outline" size="sm" className="ml-2" onClick={() => void navigator.clipboard.writeText(shown)}>Copy</Button>
              )}
            </p>
          )
        }
        const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))]
        return (
          <div key={name}>
            <div className="flex items-center gap-2">
              <p className="text-xs text-[var(--text-secondary)]">{outputLabel(name)} · {rows.length} row{rows.length === 1 ? '' : 's'}</p>
              <Button type="button" variant="outline" size="sm" onClick={() => saveCsv(name, rows)}>Save as spreadsheet</Button>
            </div>
            <div className="mt-1 max-h-64 overflow-auto rounded-[8px] border border-[var(--border-default)]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[#262626] text-[var(--text-secondary)]">
                  <tr>{columns.map((c) => <th key={c} className="px-2 py-1 font-medium">{c}</th>)}</tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className="border-t border-[var(--border-default)]">
                      {columns.map((c) => <td key={c} className="px-2 py-1 text-[var(--text-primary)]">{String(r[c] ?? '')}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      })}
    </div>
  )
}
