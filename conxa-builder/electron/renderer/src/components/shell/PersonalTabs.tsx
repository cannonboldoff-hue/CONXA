import { useQuery } from '@tanstack/react-query'
import { fetchMyImpact, fetchMyUsage } from '@/api/usageApi'

const BOX = 'rounded-[10px] border border-white/8 bg-[#252525] p-5'

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className={BOX}>
      <p className="text-sm text-zinc-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold leading-tight tabular-nums text-white">{value}</p>
      {note ? <p className="mt-1 text-xs text-zinc-400">{note}</p> : null}
    </div>
  )
}

function Problem({ children }: { children: string }) {
  return <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-200">{children}</div>
}

/** Only this person's own builds and AI credits, never the company's total. */
export function UsageTab() {
  const q = useQuery({ queryKey: ['my-usage'], queryFn: fetchMyUsage, staleTime: 30_000, retry: 1 })
  if (q.isError) return <Problem>Your usage could not be loaded. Check your connection and try again.</Problem>
  const reset = q.data?.reset_at ? new Date(q.data.reset_at) : null
  const note = reset && !Number.isNaN(reset.getTime()) ? `Counts since the last reset. Next reset ${reset.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}.` : undefined
  return (
    <div className="grid grid-cols-2 gap-3">
      <Tile label="Builds you used" value={q.data ? new Intl.NumberFormat().format(q.data.builds_used) : '…'} note={note} />
      <Tile label="AI credits you used" value={q.data ? new Intl.NumberFormat().format(q.data.ai_credits_used) : '…'} note={note} />
    </div>
  )
}

function duration(seconds: number): string {
  if (seconds < 60) return `${seconds} sec`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return `${hours} h ${minutes % 60} min`
}

/** What this person's own runs on this computer saved them. */
export function ImpactTab() {
  const q = useQuery({ queryKey: ['my-impact'], queryFn: fetchMyImpact, staleTime: 10_000 })
  if (q.isError) return <Problem>Your impact could not be loaded.</Problem>
  const d = q.data
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Tile label="Time you saved" value={d ? duration(d.saved_seconds) : '…'} note="An estimate: about 8 seconds a step by hand, minus the time each run took." />
        <Tile label="Workflows you ran" value={d ? new Intl.NumberFormat().format(d.runs) : '…'} note="Finished runs you started in this app." />
      </div>
      <div className={BOX}>
        <p className="text-sm text-zinc-400">Your top 3 workflows</p>
        {d && d.top.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-400">Run a workflow and it shows up here.</p>
        ) : (
          <ol className="mt-2 space-y-2">
            {(d?.top ?? []).map((w, i) => (
              <li key={`${w.name}-${i}`} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-white">{i + 1}. {w.name}</span>
                <span className="shrink-0 text-xs text-zinc-400">{w.runs} {w.runs === 1 ? 'run' : 'runs'} · {duration(w.saved_seconds)} saved</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  )
}
