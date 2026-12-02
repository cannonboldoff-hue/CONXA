'use client'

import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  fetchPeople,
  fetchStorage,
  saveAccessSettings,
  saveStorage,
  testStorage,
  type Storage,
} from '@/api/accessApi'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/apiBase'

const MODES: { key: Storage['sync_mode']; label: string; help: string }[] = [
  { key: 'conxa', label: "Conxa's cloud", help: 'Builders in the same group can continue each other’s work.' },
  { key: 'local', label: 'Stay on each computer', help: 'Nothing is copied. Approval and release still work.' },
  { key: 'customer_bucket', label: 'Our own storage', help: 'S3-compatible storage you own (Enterprise).' },
]

const FIELDS = [
  { key: 'endpoint', label: 'Storage address (https)' },
  { key: 'region', label: 'Region' },
  { key: 'bucket', label: 'Bucket' },
  { key: 'prefix', label: 'Folder' },
  { key: 'access_key', label: 'Access key' },
] as const

const toMillions = (value?: number | null) => (value == null ? '' : String(value / 1_000_000))
const fromMillions = (value: string) => (value === '' ? null : Math.round(Number(value) * 1_000_000))

/** Agent sign-in, per-app AI limits and where synced work is kept. Admin only. */
export function WorkspaceAccessSettings() {
  const client = useQueryClient()
  const peopleQ = useQuery({ queryKey: ['people'], queryFn: fetchPeople, retry: false })
  const storageQ = useQuery({ queryKey: ['storage'], queryFn: fetchStorage, retry: false })
  const [form, setForm] = useState<Record<string, string>>({})
  const [limits, setLimits] = useState({ studio: '', execute: '' })

  useEffect(() => {
    const channel = peopleQ.data?.settings.channel_limits ?? {}
    setLimits({ studio: toMillions(channel.studio), execute: toMillions(channel.execute) })
  }, [peopleQ.data])

  const act = useMutation({
    mutationFn: (work: () => Promise<unknown>) => work(),
    onSuccess: () => {
      toast.success('Saved')
      void client.invalidateQueries({ queryKey: ['storage'] })
      void client.invalidateQueries({ queryKey: ['people'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  if (peopleQ.isError || storageQ.isError || !storageQ.data || !peopleQ.data) return null
  const storage = storageQ.data
  const value = (key: (typeof FIELDS)[number]['key']) => form[key] ?? storage[key] ?? ''

  return (
    <section className="flex flex-col gap-5 rounded-xl border border-white/8 bg-white/[0.025] p-5 text-sm text-zinc-300">
      <div>
        <h2 className="text-base font-semibold text-white">Access and AI limits</h2>
        <label className="mt-3 flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={Boolean(peopleQ.data.settings.require_agent_sign_in)}
            onChange={(event) => {
              // Read now: the save runs later, after React has put the controlled box back.
              const next = event.target.checked
              act.mutate(() => saveAccessSettings({ require_agent_sign_in: next }))
            }}
          />
          <span>
            Ask each person to sign in before their workflows download to a computer
            <span className="block text-xs text-zinc-500">
              Installers older than this feature cannot sign in. Turn it on once people have the new installer.
            </span>
          </span>
        </label>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          {(['studio', 'execute'] as const).map((channel) => (
            <label key={channel} className="flex flex-col gap-1">
              {channel === 'studio' ? 'Build Studio' : 'Conxa Execute'} limit (million tokens a month)
              <Input
                type="number"
                min="0"
                className="w-48"
                placeholder="No limit"
                value={limits[channel]}
                onChange={(event) => setLimits({ ...limits, [channel]: event.target.value })}
              />
            </label>
          ))}
          <Button
            size="sm"
            onClick={() =>
              act.mutate(() =>
                saveAccessSettings({
                  channel_limits: { studio: fromMillions(limits.studio), execute: fromMillions(limits.execute) },
                }),
              )
            }
          >
            Save limits
          </Button>
        </div>
      </div>

      <div>
        <h2 className="text-base font-semibold text-white">Where shared work is kept</h2>
        {!storage.enabled && (
          <p className="text-xs text-amber-300">Sharing work between computers is not switched on yet.</p>
        )}
        <div className="mt-2 flex flex-col gap-2">
          {MODES.map((mode) => (
            <label key={mode.key} className="flex items-start gap-2">
              <input
                type="radio"
                name="sync-mode"
                className="mt-0.5"
                disabled={mode.key === 'customer_bucket' && !storage.bucket_allowed}
                checked={storage.sync_mode === mode.key}
                onChange={() => {
                  if (mode.key === 'customer_bucket') setForm({ ...form, mode: mode.key })
                  else {
                    setForm({})
                    act.mutate(() => saveStorage({ sync_mode: mode.key }))
                  }
                }}
              />
              <span>
                {mode.label}
                <span className="block text-xs text-zinc-500">{mode.help}</span>
              </span>
            </label>
          ))}
        </div>
        {(form.mode === 'customer_bucket' || storage.sync_mode === 'customer_bucket') && (
          <form
            className="mt-3 grid gap-3 sm:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault()
              act.mutate(() =>
                saveStorage({
                  sync_mode: 'customer_bucket',
                  endpoint: value('endpoint'),
                  region: value('region') || 'us-east-1',
                  bucket: value('bucket'),
                  prefix: value('prefix') || 'conxa',
                  access_key: value('access_key'),
                  secret_key: form.secret_key ?? '',
                }),
              )
            }}
          >
            {FIELDS.map((field) => (
              <label key={field.key} className="flex flex-col gap-1">
                {field.label}
                <Input value={value(field.key)} onChange={(e) => setForm({ ...form, [field.key]: e.target.value })} />
              </label>
            ))}
            <label className="flex flex-col gap-1">
              Secret key
              <Input
                type="password"
                autoComplete="off"
                placeholder={storage.has_secret ? 'Saved. Leave empty to keep it.' : ''}
                value={form.secret_key ?? ''}
                onChange={(e) => setForm({ ...form, secret_key: e.target.value })}
              />
            </label>
            <div className="flex gap-2 sm:col-span-2">
              <Button size="sm" type="submit">
                Save storage
              </Button>
              <Button
                size="sm"
                type="button"
                variant="outline"
                onClick={() =>
                  void testStorage()
                    .then((r) => (r.ok ? toast.success('Conxa can write to it') : toast.error(`Failed: ${r.detail}`)))
                    .catch((error) => toast.error(errorMessage(error)))
                }
              >
                Test connection
              </Button>
            </div>
          </form>
        )}
      </div>
    </section>
  )
}
