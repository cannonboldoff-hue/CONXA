'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { fetchAiSettings, saveAiSetting, type AiJob, type AiSetting } from '@/api/productApi'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { errorMessage } from '@/lib/apiBase'
import { queryKeys } from '@/lib/queryKeys'
import { useSettingsDirty } from '@/settings/useSettings'
import { useMe } from '@/settings/useMe'

const AI_JOB_TEXT: Record<AiJob, { title: string; detail: string }> = {
  building: { title: 'Building AI', detail: 'Used while people record and prepare workflows.' },
  running: { title: 'Running AI', detail: 'Used for chat, and when someone asks an AI to finish a failed run.' },
}

function AiForm({ job, current }: { job: AiJob; current: AiSetting }) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState({ ...current, api_key: '' })
  const setDirty = useSettingsDirty((s) => s.setDirty)
  const set = (patch: Partial<typeof form>) => { setDirty(true); setForm((f) => ({ ...f, ...patch })) }
  const saveM = useMutation({
    mutationFn: () => saveAiSetting(job, form),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.aiSettings, data)
      setForm((f) => ({ ...f, api_key: '' }))
      setDirty(false)
      toast.success(`${AI_JOB_TEXT[job].title} saved`)
    },
    onError: (err: unknown) => toast.error(errorMessage(err)),
  })
  const own = form.source === 'company'
  const gateway = form.auth === 'conxa_ticket'
  const field = (key: 'endpoint' | 'model' | 'vision_model' | 'api_key', label: string, placeholder: string) => (
    <div className="grid gap-1.5">
      <Label htmlFor={`${job}-${key}`} className="text-xs text-zinc-400">{label}</Label>
      <Input
        id={`${job}-${key}`}
        type={key === 'api_key' ? 'password' : 'text'}
        value={form[key] ?? ''}
        onChange={(e) => set({ [key]: e.target.value })}
        placeholder={placeholder}
        required={key === 'endpoint' || key === 'model'}
        className="border-white/10 bg-black/30 font-mono text-xs"
        autoComplete={key === 'api_key' ? 'new-password' : 'off'}
      />
    </div>
  )

  return (
    <form className="grid gap-3 border-t border-white/8 py-4 first:border-t-0 first:pt-0" onSubmit={(e) => { e.preventDefault(); saveM.mutate() }}>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium text-zinc-200">{AI_JOB_TEXT[job].title}</legend>
        <p className="text-xs text-zinc-500">{AI_JOB_TEXT[job].detail}</p>
        {([['conxa', 'Conxa’s AI'], ['company', 'Our own AI (our provider keys or our own model)']] as const).map(([value, label]) => (
          <label key={value} className="flex items-center gap-2 text-sm text-zinc-300">
            <input type="radio" name={`${job}-source`} checked={form.source === value} onChange={() => set({ source: value })} />
            {label}
          </label>
        ))}
      </fieldset>
      {job === 'running' ? (
        <fieldset className="grid gap-2">
          <legend className="text-xs text-zinc-400">Chat</legend>
          <div className="flex items-start justify-between gap-4 text-sm text-zinc-300">
            <label htmlFor={`${job}-chat-local`}>Answer chat on each computer (computers with 12 GB of memory or more). A small model is downloaded once; chat then never leaves the computer.</label>
            <Switch id={`${job}-chat-local`} checked={!!form.chat_local} onCheckedChange={(v) => set({ chat_local: v })} />
          </div>
          {form.chat_local ? (
            <label className="ml-6 grid gap-1 text-xs text-zinc-400">
              On a computer that cannot do this
              <select
                value={form.chat_fallback ?? 'running_ai'}
                onChange={(e) => set({ chat_fallback: e.target.value as 'running_ai' | 'none' })}
                className="rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200"
              >
                <option value="running_ai">Use the Running AI chosen above</option>
                <option value="none">Don’t offer chat there</option>
              </select>
            </label>
          ) : null}
        </fieldset>
      ) : null}
      {own ? (
        <>
          {field('endpoint', 'Address', 'https://ai.yourcompany.com/v1')}
          <div className="grid gap-3 sm:grid-cols-2">
            {field('model', 'Model name', 'qwen3-32b')}
            {field('vision_model', 'Model for screenshots (if different)', '')}
          </div>
          <fieldset className="grid gap-2">
            <legend className="text-xs text-zinc-400">How company computers sign in to it</legend>
            <label className="flex items-start gap-2 text-sm text-zinc-300">
              <input type="radio" className="mt-1" name={`${job}-signin`} checked={gateway} onChange={() => set({ auth: 'conxa_ticket', api_key: '' })} />
              <span>Through our gateway (recommended). Each computer gets a short-lived pass from Conxa; the real key stays on your gateway, never on a computer.</span>
            </label>
            <label className="flex items-start gap-2 text-sm text-zinc-300">
              <input type="radio" className="mt-1" name={`${job}-signin`} checked={!gateway} onChange={() => set({ auth: 'bearer' })} />
              <span>With a key that every company computer holds.</span>
            </label>
          </fieldset>
          {gateway ? (
            <p className="text-xs leading-5 text-zinc-500">
              Your gateway checks each pass with Conxa (<span className="font-mono">POST /api/v1/ai-gateway/verify</span>), so a person you remove stops working at once.
            </p>
          ) : (
            <>
              <p role="alert" className="rounded-md border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-xs leading-5 text-amber-200">
                Anyone signed in on a company computer can find this key on that computer. Use a key that is limited to this one job, or use a gateway instead.
              </p>
              {field('api_key', 'Key (leave empty if your model needs none)', current.has_key ? 'Stored. Type a new one to replace it.' : '')}
              <div className="flex items-center justify-between gap-4 text-xs text-zinc-400">
                <label htmlFor={`${job}-azure`}>Azure OpenAI (send the key as “api-key”)</label>
                <Switch id={`${job}-azure`} checked={form.auth === 'api_key_header'} onCheckedChange={(v) => set({ auth: v ? 'api_key_header' : 'bearer' })} />
              </div>
            </>
          )}
          {job === 'building' ? (
            <div className="flex items-start justify-between gap-4 text-xs text-zinc-400">
              <label htmlFor={`${job}-video`}>Still let Conxa’s video service watch recordings. If off, no recording video is sent anywhere and Conxa works from the recorded steps.</label>
              <Switch id={`${job}-video`} checked={form.video === 'conxa'} onCheckedChange={(v) => set({ video: v ? 'conxa' : 'skip' })} />
            </div>
          ) : null}
          <p className="text-xs leading-5 text-zinc-500">
            Company computers call this address themselves, so Conxa’s cloud never sees what is sent. With a key, they receive it to do so; it is never shown on screen. If it does not answer, the job fails; Conxa’s AI is not used instead. Test it from the Conxa app, under Settings.
          </p>
        </>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={saveM.isPending} className="cursor-pointer border border-cyan-400/30 bg-white/[0.04] text-cyan-200 hover:bg-white/[0.06]">
          {saveM.isPending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  )
}

export function AiTab() {
  const me = useMe().me
  const isAdmin = !me || me.workspace.is_admin === true || me.workspace.role === 'owner' || me.workspace.role === 'admin'
  const q = useQuery({ queryKey: queryKeys.aiSettings, queryFn: fetchAiSettings, enabled: isAdmin })
  if (!isAdmin) return <p className="text-sm text-zinc-400">Your admin chooses this.</p>
  if (q.isLoading) return <div className="space-y-3"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
  if (q.isError) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-sm text-zinc-300">We could not load your AI settings.</p>
        <p className="text-xs text-zinc-500">{errorMessage(q.error)}</p>
        <Button variant="outline" size="sm" onClick={() => q.refetch()}>Retry</Button>
      </div>
    )
  }
  return <div>{q.data ? (['building', 'running'] as const).map((job) => <AiForm key={job} job={job} current={q.data[job]} />) : null}</div>
}
