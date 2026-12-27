import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { deleteMySchedule, mySchedules, pauseSchedule, runScheduleNow, type MySchedule } from '@/api/myWorkflowsApi'
import { errorMessage } from '@/api/workflowApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { useOpenGuide } from '@/pages/MyWorkflowsPage'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'

export const SCHEDULES_KEY = ['my-schedules']

/** Colour is never the only signal: a glyph and words say how the last run went. */
function lastResult(last: string | null) {
  if (last === null) return { glyph: '○', text: 'Not run yet', tone: 'text-[#8e8e8e]' }
  if (last === 'completed') return { glyph: '●', text: 'Finished', tone: 'text-emerald-400' }
  if (last === 'waiting') return { glyph: '◔', text: 'Waiting for you to sign in', tone: 'text-amber-400' }
  return { glyph: '✕', text: "Didn't finish", tone: 'text-red-400' }
}

/** Everything that runs by itself on this computer. */
export function SchedulePage() {
  const guide = useOpenGuide()
  const qc = useQueryClient()
  // A run started from here answers later: say it started, and keep looking until the row changes or ten minutes pass (BUG-36).
  const [started, setStarted] = useState<{ id: string; at: number } | null>(null)
  const q = useQuery({
    queryKey: SCHEDULES_KEY, queryFn: mySchedules, retry: false,
    // A schedule that fires while the page is open shows without leaving it (T-UX-21).
    refetchInterval: started && Date.now() - started.at < 10 * 60_000 ? 5_000 : 30_000,
  })
  const [removing, setRemoving] = useState<MySchedule | null>(null)
  const remove = useMutation({
    mutationFn: deleteMySchedule,
    onSuccess: () => {
      runNow.reset() // an old "Run now" error must not outlive the schedule it was about
      return qc.invalidateQueries({ queryKey: SCHEDULES_KEY })
    },
    onSettled: () => setRemoving(null),
  })
  const pause = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => pauseSchedule(id, enabled),
    onSuccess: () => qc.invalidateQueries({ queryKey: SCHEDULES_KEY }),
  })
  const runNow = useMutation({
    mutationFn: runScheduleNow,
    onSuccess: (_d, id) => {
      setStarted({ id, at: Date.now() })
      return qc.invalidateQueries({ queryKey: SCHEDULES_KEY })
    },
  })
  const rows = q.data?.schedules ?? []
  const problem = q.error ?? remove.error ?? pause.error ?? runNow.error

  return (
    <div className="mx-auto h-full w-full max-w-2xl space-y-4 overflow-y-auto p-6">
      <PageHeader
        title="Schedule"
        inlineActions
        actions={<Button size="sm" variant="brand" disabled={guide.isPending} onClick={() => guide.mutate({ kind: 'schedule' })}>New schedule</Button>}
      />
      {problem && <p role="alert" className="text-sm text-amber-400">{errorMessage(problem, 'Schedules could not be read.')}</p>}
      {!rows.length && !q.isPending && !q.error && (
        <p className="text-sm text-[#8e8e8e]">Nothing runs by itself yet. Press New schedule to pick a workflow and a time.</p>
      )}
      <ul className="divide-y divide-white/[0.06]">
        {rows.map((s) => {
          const r = lastResult(s.last)
          return (
            <li key={s.id} className="flex items-center justify-between gap-3 py-3 text-sm">
              <span className="min-w-0">
                <span className="block truncate text-[#e8e6e3]">{s.name}</span>
                <span className="block text-xs text-[#8e8e8e]">{s.when}{s.enabled ? '' : ' · Paused'}</span>
                {!!s.uses?.length && <span className="block truncate text-xs text-[#8e8e8e]">{s.uses.join(' · ')}</span>}
                <span className={`block text-xs ${r.tone}`}><span aria-hidden>{r.glyph}</span> {r.text}</span>
                {s.reason && <span className="block text-xs text-[#8e8e8e]">{s.reason}</span>}
                {started?.id === s.id && Date.now() - started.at < 10 * 60_000 && (
                  <span className="block text-xs text-[#8e8e8e]">Started. How it went shows here when it ends.</span>
                )}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <Button size="sm" variant="ghost" disabled={runNow.isPending || !s.enabled} onClick={() => runNow.mutate(s.id)}>Run now</Button>
                <Button size="sm" variant="ghost" disabled={pause.isPending} onClick={() => pause.mutate({ id: s.id, enabled: !s.enabled })}>
                  {s.enabled ? 'Pause' : 'Resume'}
                </Button>
                <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => setRemoving(s)}>Remove</Button>
              </span>
            </li>
          )
        })}
      </ul>
      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this schedule?</AlertDialogTitle>
            <AlertDialogDescription>{removing?.name} will stop running by itself. Nothing else changes.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => removing && remove.mutate(removing.id)}>Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
