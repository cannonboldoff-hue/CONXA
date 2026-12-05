import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import type { MyWorkflow } from '@/api/myWorkflowsApi'
import { openList, startList, stepList, suggestColumns, type ListFile, type ListProgress, type ListStart } from '@/api/runListApi'
import { errorMessage } from '@/api/workflowApi'
import { Button } from '@/components/ui/button'

const muted = 'text-sm text-[#a3a3a3]'

/** One workflow, once per row of a spreadsheet: match the columns, check every row, confirm, then run. */
export function ListRunner({ workflow }: { workflow: MyWorkflow }) {
  const [path, setPath] = useState('')
  const [file, setFile] = useState<ListFile>()
  const [match, setMatch] = useState<Record<string, string>>({})
  const [checked, setChecked] = useState<ListStart>()
  const [progress, setProgress] = useState<ListProgress>()
  const [busy, setBusy] = useState<'' | 'reading' | 'running'>('')
  const [problem, setProblem] = useState('')
  const stop = useRef(false)
  const qc = useQueryClient()
  useEffect(() => {
    stop.current = false
    return () => {
      stop.current = true // leaving the page stops after the row in hand
    }
  }, [])

  const attempt = async (what: 'reading' | 'running', work: () => Promise<void>) => {
    setBusy(what)
    setProblem('')
    try {
      await work()
    } catch (e) {
      setProblem(errorMessage(e, 'The list could not be used.'))
    } finally {
      setBusy('')
    }
  }

  const choose = () =>
    attempt('reading', async () => {
      const picked = await window.conxa.pickFile({ filters: [{ name: 'Lists', extensions: ['csv', 'xlsx', 'tsv'] }] })
      if (!picked?.[0]) return
      const opened = await openList(workflow, picked[0])
      setPath(picked[0])
      setFile(opened)
      setMatch(opened.match)
      setChecked(undefined)
      setProgress(undefined)
    })

  const check = (restart: boolean) =>
    attempt('reading', async () => {
      setProgress(undefined)
      setChecked(await startList(workflow, path, match, restart))
    })

  const run = (batchId: string) =>
    attempt('running', async () => {
      stop.current = false
      let now: ListProgress
      do {
        now = await stepList(batchId)
        setProgress(now)
        void qc.invalidateQueries({ queryKey: ['my-workflow-history'] })
      } while (!stop.current && !now.stopped && now.remaining > 0)
    })

  const state = progress ?? (checked?.problems.length ? undefined : (checked as ListProgress | undefined))

  return (
    <div className="space-y-2">
      <Button type="button" size="sm" variant="ghost" disabled={busy !== ''} onClick={choose}>
        {busy === 'reading' && <Loader2 className="size-3.5 animate-spin" />}
        Run from a list…
      </Button>

      {file && (
        <div className="space-y-2 rounded-[8px] border border-white/[0.08] p-3">
          <p className={`${muted} break-all`}>{path}: {file.rows} rows. Say which column fills each field.</p>
          {workflow.inputs.map((i) => (
            <label key={i.name} className="flex items-center justify-between gap-3 text-sm text-[#a3a3a3]">
              <span>
                {i.label || i.name.replace(/_/g, ' ')}
                {i.optional && ' (optional)'}
              </span>
              <select
                className="rounded-md border border-white/10 bg-[#111] px-2 py-1 text-[#e8e6e3]"
                value={match[i.name] ?? ''}
                disabled={busy !== ''}
                onChange={(e) => {
                  setMatch((m) => ({ ...m, [i.name]: e.target.value }))
                  setChecked(undefined)
                }}
              >
                <option value="">Not in the list</option>
                {file.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                    {!i.sensitive && file.sample[0]?.[h] ? ` (for example ${file.sample[0][h].slice(0, 30)})` : ''}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" disabled={busy !== ''} onClick={() => check(false)}>
              Check the list
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy !== ''}
              onClick={() => attempt('reading', async () => setMatch((await suggestColumns(workflow, path)).match))}
            >
              Let AI suggest the columns
            </Button>
            <span className="text-xs text-[#8e8e8e]">The AI would see the column names and the first three rows.</span>
          </div>

          {checked && checked.problems.length > 0 && (
            <div role="alert" className="text-sm text-amber-400">
              <p>Nothing was run. {checked.problem_rows} rows are missing something:</p>
              {checked.problems.slice(0, 5).map((p) => (
                <p key={p.row}>Row {p.row}: {p.missing.join(', ')}</p>
              ))}
            </div>
          )}

          {state && (
            <div role="status" className="space-y-1 text-sm text-[#e8e6e3]">
              <p>
                {state.done} of {state.total} finished
                {state.failed > 0 && `, ${state.failed} did not`}
                {state.remaining > 0 && `, ${state.remaining} still to run`}.
              </p>
              {state.unknown.length > 0 && busy !== 'running' && (
                <p className="text-amber-400">
                  Check by hand, Conxa closed while running row {state.unknown.join(', ')}. It will not be run again.
                </p>
              )}
              {state.stopped && <p className="text-amber-400">{state.stopped}</p>}
              {state.results_path && <p className="break-all text-xs text-[#a3a3a3]">Results: {state.results_path}</p>}
              {state.remaining > 0 && busy !== 'running' && (
                <>
                  <p className={muted}>
                    This runs {workflow.name} {state.remaining} times, one after another. Anything it sends or saves
                    happens {state.remaining} times.
                  </p>
                  <Button type="button" size="sm" disabled={busy !== ''} onClick={() => run(state.batch_id)}>
                    Run {state.remaining} {state.remaining === 1 ? 'row' : 'rows'}
                  </Button>
                </>
              )}
              {state.remaining === 0 && busy !== 'running' && (
                <Button type="button" size="sm" variant="outline" disabled={busy !== ''} onClick={() => check(true)}>
                  Start this list over
                </Button>
              )}
              {busy === 'running' && (
                <Button type="button" size="sm" variant="outline" onClick={() => (stop.current = true)}>
                  <Loader2 className="size-3.5 animate-spin" />
                  Stop after this row
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      {problem && <p role="alert" className="text-sm text-red-400">{problem}</p>}
    </div>
  )
}
