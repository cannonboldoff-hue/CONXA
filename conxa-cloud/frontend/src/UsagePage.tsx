'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchBreakdown, fetchCompiles, type CompileUsage } from '@/api/accessApi'
import { EmptyState, ErrorState, LoadingState } from '@/components/product/ProductPrimitives'
import { cn } from '@/lib/utils'
import { errorMessage } from '@/lib/apiBase'

const VIEWS = [
  { key: 'user', label: 'By person' },
  { key: 'group', label: 'By group' },
  { key: 'workflow', label: 'By workflow' },
  { key: 'channel', label: 'By app' },
] as const

const CHANNELS: Record<string, string> = { studio: 'Building', chat: 'Chat and lists', compile: 'Compiling (not counted in your allowance)' }

const millions = (tokens: number) =>
  tokens >= 100_000 ? `${(tokens / 1_000_000).toFixed(1)}M` : tokens.toLocaleString()

function part(p?: { input_tokens: number; output_tokens: number }) {
  return p ? millions(p.input_tokens + p.output_tokens) : '–'
}

export function UsageSection() {
  const [by, setBy] = useState<(typeof VIEWS)[number]['key']>('user')
  const breakdownQ = useQuery({ queryKey: ['usage', by], queryFn: () => fetchBreakdown(by) })
  const compilesQ = useQuery({ queryKey: ['usage-compiles'], queryFn: fetchCompiles })

  return (
    <div className="flex w-full flex-col gap-4">
        <p className="text-xs text-zinc-500">
          AI agents such as Claude use your own AI subscription, so their runs use no Conxa tokens.
        </p>

        <div role="radiogroup" aria-label="Show usage" className="inline-flex w-fit rounded-lg border border-white/8 bg-white/[0.03] p-0.5">
          {VIEWS.map((view) => (
            <button
              key={view.key}
              type="button"
              role="radio"
              aria-checked={by === view.key}
              onClick={() => setBy(view.key)}
              className={cn(
                'min-h-11 rounded-md px-3 text-xs outline-none focus-visible:outline-2 focus-visible:outline-cyan-400/70 md:min-h-7',
                by === view.key ? 'bg-white/[0.1] text-white' : 'text-zinc-400 hover:text-zinc-100',
              )}
            >
              {view.label}
            </button>
          ))}
        </div>
        {breakdownQ.isLoading ? (
          <LoadingState />
        ) : breakdownQ.isError ? (
          <ErrorState message={errorMessage(breakdownQ.error)} />
        ) : !breakdownQ.data?.rows.length ? (
          <EmptyState title="No AI use yet this period" />
        ) : (
          <table className="w-full text-left text-sm text-zinc-300">
            <tbody>
              {breakdownQ.data.rows.map((row) => (
                <tr key={row.key} className="border-b border-white/8">
                  <td className="py-2">{by === 'channel' ? (CHANNELS[row.key] ?? row.key) : by === 'user' && row.name ? `${row.name} · ${row.key}` : row.key}</td>
                  <td className="py-2 text-right tabular-nums">{millions(row.tokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <details className="rounded-lg border border-white/8 p-4">
          <summary className="cursor-pointer text-sm text-zinc-300">What each compile used</summary>
          <div className="overflow-x-auto pt-3">
            <table className="w-full text-left text-xs text-zinc-300">
              <thead className="text-zinc-500">
                <tr>
                  <th className="py-1">When</th>
                  <th>Workflow</th>
                  <th className="text-right">Video</th>
                  <th className="text-right">Screenshots</th>
                  <th className="text-right">Text</th>
                  <th className="text-right">Est. cost</th>
                </tr>
              </thead>
              <tbody>
                {(compilesQ.data?.compiles ?? []).map((c: CompileUsage) => (
                  <tr key={c.compile_id} className="border-t border-white/8">
                    <td className="py-1">{new Date(c.started_at * 1000).toLocaleString()}</td>
                    <td>{c.workflow_id || '–'}</td>
                    <td className="text-right">
                      {c.video ? `${part(c.video)} · ${Math.round(c.video.seconds ?? 0)}s` : '–'}
                    </td>
                    <td className="text-right">{part(c.multimodal)}</td>
                    <td className="text-right">{part(c.text)}</td>
                    <td className="text-right">
                      ${c.est_cost_usd.toFixed(3)}
                      {c.includes_estimates ? ' *' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="pt-2 text-xs text-zinc-500">* Part of this was estimated because the provider reported no count.</p>
          </div>
        </details>
    </div>
  )
}
