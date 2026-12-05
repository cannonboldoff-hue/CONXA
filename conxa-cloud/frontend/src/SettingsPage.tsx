'use client'
import { errorMessage } from '@/lib/apiBase'
import { formatIsoDateTime, titleCase } from '@/lib/format'
import { queryKeys } from '@/lib/queryKeys'
import { toneBadgeClasses, type Tone } from '@/lib/tone'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  fetchAiSettings,
  fetchMachines,
  fetchMe,
  revokeMachine,
  saveAiSetting,
  type AiJob,
  type AiSetting,
  type MachineDevice,
  type MeResponse,
  type ProxyIdentityStatus,
} from '@/api/productApi'
import { WorkspaceAccessSettings } from '@/components/access/WorkspaceAccessSettings'
import { PageHeader } from '@/components/layout/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '@/components/product/ProductPrimitives'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  ArrowRight,
  Building2,
  ClipboardCheck,
  CreditCard,
  KeyRound,
  LockKeyhole,
  Monitor,
  ShieldCheck,
  Users,
} from 'lucide-react'


function proxyStatusTone(status?: ProxyIdentityStatus): Tone {
  if (status === 'trusted') return 'good'
  if (!status) return 'neutral'
  return 'warn'
}

function StatusBadge({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  return (
    <Badge variant="outline" className={toneBadgeClasses(tone)}>
      {label}
    </Badge>
  )
}

function identityStatusLabel(status?: ProxyIdentityStatus) {
  if (status === 'trusted') return 'Trusted'
  if (!status) return 'Local session'
  return 'Needs attention'
}

function FieldRow({ label, value, mono = false }: { label: string; value?: string | null; mono?: boolean }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-4 border-t border-white/6 py-3 first:border-t-0">
      <span className="text-sm text-zinc-500">{label}</span>
      <span className={mono ? 'min-w-0 truncate font-mono text-xs text-zinc-200' : 'min-w-0 truncate text-sm font-medium text-zinc-200'}>
        {value || 'Not configured'}
      </span>
    </div>
  )
}

function PostureRow({
  icon: Icon,
  label,
  detail,
  status,
  tone,
}: {
  icon: typeof ShieldCheck
  label: string
  detail: string
  status: string
  tone: Tone
}) {
  return (
    <div className="flex items-start gap-3 border-t border-white/6 py-4 first:border-t-0">
      <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-white/8 bg-white/[0.035] text-zinc-300">
        <Icon className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium text-white">{label}</p>
          <StatusBadge label={status} tone={tone} />
        </div>
        <p className="mt-1 text-sm leading-6 text-zinc-500">{detail}</p>
      </div>
    </div>
  )
}

function SettingsCard({
  title,
  icon: Icon,
  children,
}: {
  title: string
  icon: typeof ShieldCheck
  children: ReactNode
}) {
  return (
    <Card className="border-white/8 bg-white/[0.025] shadow-none">
      <CardHeader className="border-b border-white/6 pb-3">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold text-white">
          <Icon className="size-4 text-zinc-400" />
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-4">{children}</CardContent>
    </Card>
  )
}

function AdminLink({
  href,
  icon: Icon,
  title,
  detail,
}: {
  href: string
  icon: typeof ShieldCheck
  title: string
  detail: string
}) {
  return (
    <Link
      href={href}
      className="group flex min-h-24 items-start gap-3 rounded-lg border border-white/8 bg-black/20 p-4 transition-colors hover:border-white/14 hover:bg-white/[0.045]"
    >
      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-white/8 bg-white/[0.035] text-zinc-300">
        <Icon className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-white">{title}</p>
        <p className="mt-1 text-sm leading-6 text-zinc-500">{detail}</p>
      </div>
      <ArrowRight className="mt-1 size-4 shrink-0 text-zinc-600 transition-colors group-hover:text-zinc-300" />
    </Link>
  )
}

const formatIsoTime = formatIsoDateTime

function MachineDeviceList() {
  const queryClient = useQueryClient()
  const machinesQ = useQuery({ queryKey: queryKeys.machines, queryFn: fetchMachines })
  const revokeM = useMutation({
    mutationFn: revokeMachine,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.machines }),
  })

  const machines: MachineDevice[] = machinesQ.data?.machines ?? []

  return (
    <SettingsCard title="Build Studio Devices" icon={Monitor}>
      {machinesQ.isLoading ? <LoadingState /> : null}
      {machinesQ.isError ? <ErrorState message={errorMessage(machinesQ.error)} /> : null}
      {!machinesQ.isLoading && !machinesQ.isError && machines.length === 0 ? (
        <EmptyState title="No devices registered yet" description="Devices appear here the first time Build Studio compiles or signs in from a new machine." />
      ) : null}
      {machines.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="min-w-[40rem] w-full text-left text-sm">
            <thead className="border-b border-white/6 text-xs text-zinc-500">
              <tr>
                <th className="px-2 py-2 font-medium">Machine</th>
                <th className="px-2 py-2 font-medium">First seen</th>
                <th className="px-2 py-2 font-medium">Last seen</th>
                <th className="px-2 py-2 font-medium">Last IP</th>
                <th className="px-2 py-2 font-medium">Status</th>
                <th className="px-2 py-2 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6">
              {machines.map((machine) => (
                <tr key={machine.machine_hash} className="hover:bg-white/[0.025]">
                  <td className="px-2 py-2 font-mono text-xs text-zinc-400">{machine.machine_hash.slice(0, 12)}…</td>
                  <td className="px-2 py-2 whitespace-nowrap text-zinc-300">{formatIsoTime(machine.first_seen)}</td>
                  <td className="px-2 py-2 whitespace-nowrap text-zinc-300">{formatIsoTime(machine.last_seen)}</td>
                  <td className="px-2 py-2 font-mono text-xs text-zinc-500">{machine.last_ip || '—'}</td>
                  <td className="px-2 py-2">
                    <StatusBadge label={machine.revoked ? 'Revoked' : 'Active'} tone={machine.revoked ? 'bad' : 'good'} />
                  </td>
                  <td className="px-2 py-2 text-right">
                    {!machine.revoked ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-zinc-400 hover:text-red-300"
                        disabled={revokeM.isPending}
                        onClick={() => {
                          if (window.confirm(`Revoke device ${machine.machine_hash.slice(0, 12)}…? It will need to re-register to compile again.`)) {
                            revokeM.mutate(machine.machine_hash)
                          }
                        }}
                      >
                        Revoke
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </SettingsCard>
  )
}

const AI_JOB_TEXT: Record<AiJob, { title: string; detail: string }> = {
  building: { title: 'Building AI', detail: 'Used while people record and prepare workflows.' },
  running: { title: 'Running AI', detail: 'Used for chat, and when someone asks an AI to finish a failed run.' },
}

function AiForm({ job, current }: { job: AiJob; current: AiSetting }) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState({ ...current, api_key: '' })
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))
  const saveM = useMutation({
    mutationFn: () => saveAiSetting(job, form),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.aiSettings, data)
      set({ api_key: '' })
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
          <label className="flex items-start gap-2 text-sm text-zinc-300">
            <input type="checkbox" className="mt-1" checked={!!form.chat_local} onChange={(e) => set({ chat_local: e.target.checked })} />
            <span>Answer chat on each computer (computers with 12 GB of memory or more). A small model is downloaded once; chat then never leaves the computer.</span>
          </label>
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
              <label className="flex items-center gap-2 text-xs text-zinc-400">
                <input type="checkbox" checked={form.auth === 'api_key_header'} onChange={(e) => set({ auth: e.target.checked ? 'api_key_header' : 'bearer' })} />
                Azure OpenAI (send the key as “api-key”)
              </label>
            </>
          )}
          {job === 'building' ? (
            <label className="flex items-start gap-2 text-xs text-zinc-400">
              <input type="checkbox" className="mt-0.5" checked={form.video === 'conxa'} onChange={(e) => set({ video: e.target.checked ? 'conxa' : 'skip' })} />
              <span>Still let Conxa’s video service watch recordings. If off, no recording video is sent anywhere and Conxa works from the recorded steps.</span>
            </label>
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

function AiPanel({ isAdmin }: { isAdmin: boolean }) {
  const q = useQuery({ queryKey: queryKeys.aiSettings, queryFn: fetchAiSettings, enabled: isAdmin })
  return (
    <SettingsCard title="Whose AI your company uses" icon={LockKeyhole}>
      {!isAdmin ? <EmptyState title="Owner or admin required" description="Your workspace admin chooses this for everyone." /> : null}
      {q.isLoading ? <LoadingState /> : null}
      {q.isError ? <ErrorState message={errorMessage(q.error)} /> : null}
      {q.data ? (['building', 'running'] as const).map((job) => <AiForm key={job} job={job} current={q.data[job]} />) : null}
    </SettingsCard>
  )
}

function SettingsBody({ me }: { me: MeResponse }) {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(22rem,0.9fr)]">
        <SettingsCard title="Workspace" icon={Building2}>
          <FieldRow label="Workspace name" value={me.workspace.name} />
          <FieldRow label="Current role" value={titleCase(me.workspace.role)} />
          <details className="text-xs text-zinc-500">
            <summary className="cursor-pointer py-2">Details</summary>
            <FieldRow label="Workspace slug" value={me.workspace.slug} mono />
            <FieldRow label="Workspace ID" value={me.workspace.id} mono />
          </details>
        </SettingsCard>

        <SettingsCard title="Access & Security" icon={ShieldCheck}>
          <PostureRow
            icon={LockKeyhole}
            label="Authentication"
            detail="Dashboard access is bound to the active Clerk organization context."
            status={me.auth_required ? 'Enforced' : 'Local mode'}
            tone={me.auth_required ? 'good' : 'warn'}
          />
          <PostureRow
            icon={KeyRound}
            label="Session verification"
            detail="Shows whether this dashboard request is tied to a verified workspace identity."
            status={identityStatusLabel(me.proxy_identity_status)}
            tone={proxyStatusTone(me.proxy_identity_status)}
          />
          <PostureRow
            icon={Users}
            label="Signed-in user"
            detail={me.user.email ?? me.user.id}
            status={titleCase(me.user.auth_provider)}
            tone="neutral"
          />
        </SettingsCard>
      </div>

      <SettingsCard title="Administration" icon={Users}>
        <div className="grid gap-3 md:grid-cols-3">
          <AdminLink href="/people" icon={Users} title="People" detail="Invite people and manage their access." />
          <AdminLink href="/billing" icon={CreditCard} title="Billing" detail="Review plan, usage, and subscription state." />
          <AdminLink href="/audit" icon={ClipboardCheck} title="Audit" detail="Inspect workspace activity and export evidence." />
        </div>
      </SettingsCard>

      <WorkspaceAccessSettings />

      <MachineDeviceList />

      <AiPanel isAdmin={me.workspace.role === 'owner' || me.workspace.role === 'admin'} />
    </div>
  )
}

export function SettingsPage() {
  const meQ = useQuery({ queryKey: queryKeys.me, queryFn: fetchMe })

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader
        title="Settings"
        description="Workspace identity and admin entry points."
        info="Workspace identity, access context, and admin entry points."
      />
      <div className="mx-auto w-full max-w-6xl px-4 py-4 sm:px-6">
        {meQ.isLoading ? <LoadingState /> : null}
        {meQ.isError ? <ErrorState message={errorMessage(meQ.error)} /> : null}
        {meQ.data ? <SettingsBody me={meQ.data} /> : null}
      </div>
    </div>
  )
}
