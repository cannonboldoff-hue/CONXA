'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchBreakdown, fetchCompiles, type CompileUsage } from '@/api/accessApi'
import { fetchEntitlements } from '@/api/productApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '@/components/product/ProductPrimitives'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/apiBase'

const VIEWS = [
  { key: 'user', label: 'By person' },
  { key: 'group', label: 'By group' },
  { key: 'workflow', label: 'By workflow' },
  { key: 'channel', label: 'By app' },
] as const

const CHANNELS: Record<string, string> = { studio: 'Build Studio', execute: 'Conxa Execute', compile: 'Compiling' }

const millions = (tokens: number) =>
  tokens >= 100_000 ? `${(tokens / 1_000_000).toFixed(1)}M` : tokens.toLocaleString()

function part(p?: { input_tokens: number; output_tokens: number }) {
  return p ? millions(p.input_tokens + p.output_tokens) : '–'
}

export function UsagePage() {
  const [by, setBy] = useState<(typeof VIEWS)[number]['key']>('user')
  const entitlementsQ = useQuery({ queryKey: ['entitlements'], queryFn: fetchEntitlements })
  const breakdownQ = useQuery({ queryKey: ['usage', by], queryFn: () => fetchBreakdown(by) })
  const compilesQ = useQuery({ queryKey: ['usage-compiles'], queryFn: fetchCompiles })
  const ai = entitlementsQ.data?.meters.ai_usage_credits ?? entitlementsQ.data?.meters.human_edit_tokens
  const compile = entitlementsQ.data?.meters.compile_credits

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title="Usage" description="AI tokens and compile credits this period." />
      <main className="flex w-full max-w-5xl flex-col gap-4 px-4 py-4 sm:px-6">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-white/8 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-zinc-500">AI tokens used</p>
            <p className="text-lg font-semibold text-white">
              {ai ? `${millions(ai.used)}${ai.limit ? ` of ${millions(ai.limit)}` : ''}` : '–'}
            </p>
            <p className="text-xs text-zinc-500">{ai?.remaining != null ? `${millions(ai.remaining)} left` : ''}</p>
          </div>
          <div className="rounded-lg border border-white/8 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-zinc-500">Compile credits used</p>
            <p className="text-lg font-semibold text-white">
              {compile ? `${compile.used}${compile.limit ? ` of ${compile.limit}` : ''}` : '–'}
            </p>
            <p className="text-xs text-zinc-500">{compile?.remaining != null ? `${compile.remaining} left` : ''}</p>
          </div>
        </div>
        <p className="text-xs text-zinc-500">
          AI agents such as Claude use your own AI subscription, so their runs use no Conxa tokens.
        </p>

        <div className="flex flex-wrap gap-2">
          {VIEWS.map((view) => (
            <Button key={view.key} size="sm" variant={by === view.key ? 'default' : 'outline'} onClick={() => setBy(view.key)}>
              {view.label}
            </Button>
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
                  <td className="py-2">{by === 'channel' ? (CHANNELS[row.key] ?? row.key) : row.key}</td>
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
      </main>
    </div>
  )
}
