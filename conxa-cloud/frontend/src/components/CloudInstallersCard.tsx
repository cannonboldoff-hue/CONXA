'use client'

import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Apple, Download, Loader2, MonitorSmartphone, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { errorMessage } from '@/lib/apiBase'
import { formatEpochDateOnly } from '@/lib/format'
import {
  fetchInstallerBuilds,
  saveInstallerBranding,
  startInstallerBuild,
  type InstallerPlatform,
} from '@/api/workflowsApi'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const KEY = ['installer-builds'] as const
const MAX_LOGO_BYTES = 500 * 1024

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] ?? '')
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file.'))
    reader.readAsDataURL(file)
  })
}

function formatBytes(size?: number) {
  if (!size) return ''
  return size < 1024 * 1024 ? `${Math.ceil(size / 1024)} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`
}

function PlatformRow({ icon, name, hint, p }: { icon: React.ReactNode; name: string; hint: string; p: InstallerPlatform }) {
  const status: Record<InstallerPlatform['state'], string> = {
    not_built: 'Not built yet',
    building: 'Building…',
    ready: 'Ready',
    failed: 'Something went wrong',
    expired: 'Needs to be built again',
  }
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-3">
        <div className="text-zinc-400">{icon}</div>
        <div className="min-w-0">
          <p className="text-sm font-medium text-white">{name}</p>
          <p className="truncate text-xs text-zinc-500">
            {p.state === 'ready'
              ? [p.filename, formatBytes(p.size), p.built_at ? `built ${formatEpochDateOnly(p.built_at)}` : ''].filter(Boolean).join(' · ')
              : p.state === 'failed' && p.error
                ? p.error
                : hint}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {p.state === 'building' ? <Loader2 className="size-3.5 animate-spin text-zinc-400" /> : null}
        <span className="text-xs text-zinc-400">{status[p.state]}</span>
        {p.state === 'ready' && p.download_url ? (
          <Button asChild size="sm" variant="outline" className="border-white/10 bg-white/[0.04] text-zinc-200">
            <a href={p.download_url} download={p.filename}>
              <Download className="size-3.5" />
              Download
            </a>
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/** Skill Packages → Installer: the Windows and Mac installers Conxa builds for the company's customers. Admin only. */
export function CloudInstallersCard() {
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: KEY,
    queryFn: fetchInstallerBuilds,
    retry: false,
    // While a build runs, look again every few seconds so the page changes by itself.
    refetchInterval: (query) => (query.state.data?.building ? 8000 : false),
  })
  const [name, setName] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const data = q.data
  const shownName = name ?? data?.display_name ?? ''

  const save = useMutation({
    mutationFn: async (logo?: File) => {
      const logo_base64 = logo ? await readAsBase64(logo) : undefined
      return saveInstallerBranding({ display_name: shownName.trim(), ...(logo_base64 !== undefined ? { logo_base64 } : {}) })
    },
    onSuccess: () => {
      setName(null)
      void qc.invalidateQueries({ queryKey: KEY })
      toast.success('Saved. Build the installers again to use the new name or logo.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  const build = useMutation({
    mutationFn: async () => {
      // Save the name first so the build uses what is on screen.
      if (name !== null && name.trim() !== data?.display_name) await saveInstallerBranding({ display_name: name.trim() })
      return startInstallerBuild()
    },
    onSuccess: () => {
      setName(null)
      void qc.invalidateQueries({ queryKey: KEY })
      toast.success('Building your installers. This usually takes a few minutes.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  function onLogoPicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.type !== 'image/png') return void toast.error('The logo must be a PNG picture.')
    if (file.size > MAX_LOGO_BYTES) return void toast.error('The logo is too large. Use a PNG under 500 KB.')
    if (!shownName.trim()) return void toast.error('Add your company name first.')
    save.mutate(file)
  }

  const everBuilt = data && (data.platforms.win.state !== 'not_built' || data.platforms.mac.state !== 'not_built')
  const canBuild = !!data && data.configured && data.published && !data.building && shownName.trim().length > 0

  return (
    <Card className="gap-0 border-white/8 bg-white/[0.03] py-0 shadow-none">
      <CardHeader className="border-b border-white/8 py-3">
        <CardTitle className="text-sm font-semibold text-white">Installers for your customers</CardTitle>
        <p className="mt-0.5 text-xs text-zinc-600">
          Give this to the people who will run your workflows. It sets up everything on their computer and keeps it up to date.
        </p>
      </CardHeader>
      <CardContent className="space-y-3 p-4">
        {q.isLoading ? (
          <div className="h-24 animate-pulse rounded-lg bg-white/[0.04]" />
        ) : q.isError ? (
          <p className="text-sm text-zinc-400">{errorMessage(q.error, 'Only an admin can build installers.')}</p>
        ) : data ? (
          <>
            <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
              <div className="space-y-1.5">
                <Label htmlFor="installer-company" className="text-xs text-zinc-400">Company name</Label>
                <Input
                  id="installer-company"
                  value={shownName}
                  maxLength={64}
                  placeholder="Your company"
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-zinc-400">Logo (PNG, optional)</Label>
                <div>
                  <input ref={fileRef} type="file" accept="image/png" className="hidden" onChange={onLogoPicked} />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="border-white/10 bg-white/[0.04] text-zinc-200"
                    disabled={save.isPending}
                    onClick={() => fileRef.current?.click()}
                  >
                    {data.has_logo ? 'Change logo' : 'Add logo'}
                  </Button>
                </div>
              </div>
            </div>

            {!data.published ? (
              <p className="rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                Publish at least one workflow first. The installer needs it to know what to bring to your customers' computers.
              </p>
            ) : null}
            {!data.configured ? (
              <p className="rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2 text-xs text-zinc-400">
                Installer building isn't set up on this server yet. Contact Conxa support.
              </p>
            ) : null}

            <div className="space-y-2">
              <PlatformRow icon={<MonitorSmartphone className="size-4" />} name="Windows" hint="For Windows computers (.exe)" p={data.platforms.win} />
              <PlatformRow icon={<Apple className="size-4" />} name="Mac" hint="For Macs, both Apple Silicon and Intel (.pkg)" p={data.platforms.mac} />
            </div>

            <div className="flex items-center justify-between gap-3">
              <p className="text-[11px] text-zinc-600">
                Installers carry your company's private key. Share the download link only with people you trust.
              </p>
              <Button size="sm" disabled={!canBuild || build.isPending} onClick={() => build.mutate()}>
                {build.isPending || data.building ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                {data.building ? 'Building…' : everBuilt ? 'Build again' : 'Build installers'}
              </Button>
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  )
}
