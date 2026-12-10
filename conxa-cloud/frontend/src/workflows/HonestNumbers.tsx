'use client'

import { useState } from 'react'
import { XCircle } from 'lucide-react'
import type { HonestNumbers as Honest } from '@/api/adminApi'
import { kindWord } from '@/workflows/words'

const hm = (ms: number) => {
  const m = Math.round(ms / 60_000)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}

function Row({ label, value, help, bad }: { label: string; value: React.ReactNode; help: string; bad?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="border-b border-white/8 py-3 last:border-b-0">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-zinc-300">{label}</p>
        <div className="flex items-center gap-2">
          <span className={`text-sm tabular-nums ${bad ? 'text-red-200' : 'text-zinc-100'}`}>{value}</span>
          <button type="button" aria-label="What does this mean?" aria-expanded={open} onClick={() => setOpen((v) => !v)}
            className="flex size-11 items-center justify-center rounded-full text-xs text-zinc-400 outline-none hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-cyan-400/70 md:size-7">?</button>
        </div>
      </div>
      {open && <p className="mt-1 text-xs text-zinc-400">{help}</p>}
    </div>
  )
}

export function HonestNumbers({ data }: { data: Honest }) {
  const [kindOpen, setKindOpen] = useState(false)
  return (
    <section aria-labelledby="honest-h" className="space-y-1">
      <h2 id="honest-h" className="text-sm font-semibold text-zinc-100">How it is doing</h2>
      <div>
        <Row label="Worked while the website did not change" value={data.worked_unchanged_rate === null ? 'Not measured yet' : `${Math.round(data.worked_unchanged_rate * 100)}%`}
          help="Of the runs where the website looked the same as when it was recorded, how many finished." />
        <Row bad={(data.wrong_actions ?? 0) > 0} label="Wrong actions"
          value={data.wrong_actions === null ? 'Not measured yet' : data.wrong_actions > 0 ? <span className="inline-flex items-center gap-1.5"><XCircle className="size-4" aria-hidden />{data.wrong_actions}. Check this now</span> : data.wrong_actions}
          help="Times a step acted on the wrong thing. This must be zero." />
        <Row label="Time from “it broke” to “it was fixed”" value={data.time_to_fix_ms === null ? 'No fixes yet' : hm(data.time_to_fix_ms)}
          help="From the first failed run to the fix being deployed." />
        <Row label="How often an AI fix held on the next run" value={data.fix_held_rate === null ? 'No AI fixes yet' : `${Math.round(data.fix_held_rate * 100)}%`}
          help="Of AI fixes that were deployed, how many worked on the next run." />
        <div className="py-3">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-zinc-300">What fixed each kind of change</p>
            <button type="button" aria-label="What does this mean?" aria-expanded={kindOpen} onClick={() => setKindOpen((v) => !v)}
              className="flex size-11 items-center justify-center rounded-full text-xs text-zinc-400 outline-none hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-cyan-400/70 md:size-7">?</button>
          </div>
          {kindOpen && <p className="mt-1 text-xs text-zinc-400">Always by kind of change, never one number.</p>}
          {data.by_kind.length === 0 ? (
            <p className="mt-2 text-sm text-zinc-400">No changes to show yet.</p>
          ) : (
            <table className="mt-2 w-full text-left text-sm">
              <thead className="text-xs text-zinc-400"><tr><th scope="col" className="py-1 font-medium">Kind of change</th><th scope="col" className="py-1 text-right font-medium">By rules</th><th scope="col" className="py-1 text-right font-medium">By an AI</th><th scope="col" className="py-1 text-right font-medium">Needed a person</th></tr></thead>
              <tbody>{data.by_kind.map((k) => (
                <tr key={k.kind} className="border-t border-white/8 tabular-nums"><td className="py-1.5 text-zinc-200">{kindWord(k.kind)}</td><td className="text-right text-zinc-300">{k.rules}</td><td className="text-right text-zinc-300">{k.ai}</td><td className="text-right text-zinc-300">{k.person}</td></tr>
              ))}</tbody>
            </table>
          )}
        </div>
      </div>
      {data.older_runs_unrecorded && <p className="text-[11px] text-zinc-500">Older runs did not record this.</p>}
    </section>
  )
}
