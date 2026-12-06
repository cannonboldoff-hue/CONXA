'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { fetchAlerts, saveAlerts, type AlertSettings } from '@/api/adminApi'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { errorMessage } from '@/lib/apiBase'

const KEY = ['alerts']

const ROWS: { key: keyof AlertSettings; label: string; help: string }[] = [
  { key: 'scheduled_stop_email', label: 'Email me when a scheduled run stops', help: 'The person whose computer ran it gets the email too.' },
  {
    key: 'share_failure_shape',
    label: 'Share the shape of failures with Conxa',
    help: 'Only which kind of problem happened, never what was on the page or what anyone typed. It helps Conxa write new rules.',
  },
]

export function AlertsTab() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: KEY, queryFn: fetchAlerts, retry: false })
  const save = useMutation({
    mutationFn: saveAlerts,
    onMutate: async (next) => {
      await qc.cancelQueries({ queryKey: KEY })
      const before = qc.getQueryData<AlertSettings>(KEY)
      qc.setQueryData(KEY, next)
      return { before }
    },
    onError: (err, _v, ctx) => {
      qc.setQueryData(KEY, ctx?.before)
      toast.error(errorMessage(err))
    },
  })

  if (q.isLoading) return <div className="space-y-4"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
  if (q.isError || !q.data) {
    return (
      <div className="space-y-2" role="alert">
        <p className="text-sm text-zinc-300">We could not load your alert settings.</p>
        <p className="text-xs text-zinc-500">{errorMessage(q.error)}</p>
        <Button variant="outline" size="sm" onClick={() => q.refetch()}>Retry</Button>
      </div>
    )
  }
  const data = q.data
  return (
    <ul className="space-y-5">
      {ROWS.map((r) => (
        <li key={r.key} className="flex items-start justify-between gap-4">
          <div>
            <label htmlFor={`alert-${r.key}`} className="text-sm font-medium text-zinc-100">{r.label}</label>
            <p className="mt-0.5 text-sm text-zinc-400">{r.help}</p>
          </div>
          <Switch id={`alert-${r.key}`} checked={data[r.key]} onCheckedChange={(v) => save.mutate({ ...data, [r.key]: v })} />
        </li>
      ))}
    </ul>
  )
}
