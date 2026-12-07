'use client'

import { useEffect, useState } from 'react'
import { getStudioManifest, type StudioManifest } from '@/api/workflowsApi'
import { primaryBtn } from './ui'

const CARDS: { name: string; note: string; pick: (m: StudioManifest) => string | undefined }[] = [
  { name: 'Windows', note: 'Windows 10 or 11 · .exe installer', pick: (m) => m.win_url },
  { name: 'Mac, Apple chip', note: 'M1 and newer · .dmg', pick: (m) => m.mac_url },
  { name: 'Mac, Intel chip', note: 'Older Macs · .dmg', pick: (m) => m.mac_x64_url },
]

export function DownloadCards() {
  const [m, setM] = useState<StudioManifest | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    getStudioManifest().then(setM).catch(() => setFailed(true))
  }, [])

  return (
    <div className="mt-10">
      <div className="grid gap-4 md:grid-cols-3">
        {CARDS.map((c) => {
          const url = m ? c.pick(m) : undefined
          return (
            <div key={c.name} className="flex flex-col gap-3 rounded-2xl border border-white/14 bg-[#0b0f14] p-6">
              <h2 className="m-0 text-xl font-semibold">{c.name}</h2>
              <p className="m-0 text-sm text-[#9ba3af]">{c.note}</p>
              {url ? (
                <a href={url} className={`${primaryBtn()} mt-2`}>
                  Download
                </a>
              ) : (
                <span className="mt-2 text-sm text-[#9ba3af]">
                  {failed ? 'Not available right now. Try again shortly.' : 'Checking…'}
                </span>
              )}
            </div>
          )
        })}
      </div>
      {m?.version && <p className="mt-4 text-sm text-[#9ba3af]">Latest version: {m.version.replace(/^studio-v/, '')}</p>}
      <p className="mt-2 text-sm text-[#9ba3af]">Not sure which Mac you have? Apple menu, About This Mac: &quot;Chip&quot; says Apple or Intel.</p>
    </div>
  )
}
