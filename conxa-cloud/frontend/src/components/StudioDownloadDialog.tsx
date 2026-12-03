'use client'

import { useState } from 'react'
import { Monitor, Download, CheckCircle2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { errorMessage } from '@/lib/apiBase'
import { getStudioManifest } from '@/api/workflowsApi'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
}

type Target = 'win' | 'mac_arm64' | 'mac_x64'

const TARGET_NAME: Record<Target, string> = { win: 'Windows', mac_arm64: 'Mac', mac_x64: 'Mac' }

export function StudioDownloadDialog({ open, onOpenChange }: Props) {
  const [downloading, setDownloading] = useState(false)
  const [downloaded, setDownloaded] = useState(false)
  const [target, setTarget] = useState<Target>('win')

  async function handleDownload(which: Target = target) {
    setDownloading(true)
    setTarget(which)
    try {
      const manifest = await getStudioManifest()
      const url = which === 'win' ? manifest.win_url : which === 'mac_arm64' ? manifest.mac_url : manifest.mac_x64_url
      if (url) {
        window.open(url, '_blank', 'noopener')
        setDownloaded(true)
      } else {
        // Manifest fetched fine but has no build listed for this computer — used to
        // silently no-op, leaving someone staring at a button that appeared
        // to do nothing.
        toast.error(`No ${TARGET_NAME[which]} download is available right now. Try again shortly, or contact support.`)
      }
    } catch (err) {
      // A try/finally with no catch used to let this reach the browser as an
      // unhandled rejection: the spinner stopped, nothing downloaded, and no
      // one saw why.
      toast.error(errorMessage(err, "Couldn't get the download link. Try again shortly."))
    } finally {
      setDownloading(false)
    }
  }

  function handleOpenChange(next: boolean) {
    if (!next) setDownloaded(false)
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="mb-1 flex items-center gap-2">
            <Monitor className="size-5 text-zinc-400" />
            <DialogTitle>
              {downloaded ? 'Installer downloading…' : 'Get Conxa Build Studio'}
            </DialogTitle>
          </div>
          <DialogDescription>
            {downloaded
              ? 'Run the downloaded installer, then come back here and click "New Workflow" to start recording.'
              : 'Build Studio is a desktop app for Windows and Mac where you record and publish workflows. Download it once, then use it to create workflows.'}
          </DialogDescription>
        </DialogHeader>

        {downloaded ? (
          <div className="space-y-3">
            <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-4 py-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-400" />
                <div className="text-xs text-emerald-300 leading-relaxed">
                  <p className="font-medium mb-0.5">Next steps</p>
                  <ol className="list-decimal list-inside space-y-0.5 text-emerald-400">
                    {target === 'win' ? (
                      <li>Run the downloaded <span className="font-mono">.exe</span> installer</li>
                    ) : (
                      <li>Open the downloaded <span className="font-mono">.dmg</span> and drag Conxa Build Studio into Applications</li>
                    )}
                    <li>Launch Conxa Build Studio</li>
                    <li>Come back and click &quot;New Workflow&quot;</li>
                  </ol>
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                className="flex-1"
                onClick={() => void handleDownload()}
                disabled={downloading}
              >
                <Download className="size-3.5" />
                {downloading ? 'Getting link…' : 'Download again'}
              </Button>
              <Button size="sm" className="flex-1" onClick={() => onOpenChange(false)}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-lg border border-white/8 bg-white/[0.03] px-4 py-3 text-xs text-zinc-400 leading-relaxed">
              <p className="font-medium text-zinc-300 mb-1.5">How it works</p>
              <ol className="list-decimal list-inside space-y-1">
                <li>Download and run the Build Studio installer below</li>
                <li>Record a browser workflow inside Build Studio</li>
                <li>Publish — your skill package appears here automatically</li>
              </ol>
            </div>
            <Button
              className="w-full"
              size="sm"
              onClick={() => void handleDownload('win')}
              disabled={downloading}
            >
              <Download className="size-3.5" />
              {downloading ? 'Getting download link…' : 'Download Build Studio for Windows'}
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" className="flex-1" onClick={() => void handleDownload('mac_arm64')} disabled={downloading}>
                <Download className="size-3.5" />
                Mac (M1 or newer)
              </Button>
              <Button variant="outline" size="sm" className="flex-1" onClick={() => void handleDownload('mac_x64')} disabled={downloading}>
                <Download className="size-3.5" />
                Mac (Intel)
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
