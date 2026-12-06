'use client'

import { type ReactNode, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { AboutTab } from '@/settings/AboutTab'
import { AccountTab } from '@/settings/AccountTab'
import { AiTab } from '@/settings/AiTab'
import { AlertsTab } from '@/settings/AlertsTab'
import { CompanyTab } from '@/settings/CompanyTab'
import { SETTINGS_TABS, useSettings, useSettingsDirty, type SettingsTab } from '@/settings/useSettings'

const TABS: Record<SettingsTab, { label: string; blurb: string; body: () => ReactNode }> = {
  account: { label: 'Account', blurb: 'You, and the company you are signed in to.', body: () => <AccountTab /> },
  company: { label: 'Company', blurb: 'Your company’s details.', body: () => <CompanyTab /> },
  ai: { label: 'AI', blurb: 'Whose AI Conxa uses. Building and everyday running are chosen separately.', body: () => <AiTab /> },
  alerts: { label: 'Alerts', blurb: 'What Conxa tells you about.', body: () => <AlertsTab /> },
  about: { label: 'About', blurb: 'What to quote when you write to support.', body: () => <AboutTab /> },
}

/** Settings pop-up. Open state is the URL (`?settings=tab`), see useSettings. */
export function SettingsDialog() {
  const { tab, switchTab, close } = useSettings()
  const { dirty, setDirty } = useSettingsDirty()
  const [asking, setAsking] = useState(false)
  const [last, setLast] = useState<SettingsTab>('account')
  if (tab && tab !== last) setLast(tab)
  const shown = tab ?? last

  const tryClose = () => {
    if (dirty) setAsking(true)
    else close()
  }
  const discard = () => { setDirty(false); setAsking(false); close() }
  const choose = (t: SettingsTab) => { setAsking(false); switchTab(t) }

  return (
    <Dialog open={tab !== null} onOpenChange={(o) => { if (!o) tryClose() }}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[560px] max-h-[calc(100vh-2rem)] w-[800px] max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden border-white/10 bg-[#0d0f12] p-0 sm:max-w-[800px] sm:flex-row"
      >
        <nav aria-label="Settings sections" className="flex shrink-0 gap-1 overflow-x-auto border-b border-white/8 p-3 sm:w-[200px] sm:flex-col sm:overflow-visible sm:border-r sm:border-b-0">
          <DialogTitle className="hidden px-2 pb-2 text-sm font-semibold text-zinc-100 sm:block">Settings</DialogTitle>
          {SETTINGS_TABS.map((t) => (
            <button
              key={t}
              type="button"
              aria-current={t === shown ? 'page' : undefined}
              onClick={() => choose(t)}
              className={cn(
                'min-h-11 shrink-0 rounded-md px-2.5 text-left text-sm outline-none focus-visible:outline-2 focus-visible:outline-cyan-400/70 sm:min-h-9',
                t === shown ? 'bg-white/[0.07] text-white' : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100',
              )}
            >
              {TABS[t].label}
            </button>
          ))}
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-white/8 px-7 py-3">
            <h2 className="text-sm font-semibold text-zinc-100">{TABS[shown].label}</h2>
            <Button variant="ghost" size="icon-sm" aria-label="Close settings" onClick={tryClose}><X aria-hidden /></Button>
          </div>
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-7 py-6">
            {asking && (
              <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                <span className="flex-1">You have changes that are not saved.</span>
                <Button variant="outline" size="sm" className="min-h-11 sm:min-h-7" onClick={discard}>Discard</Button>
                <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-7" onClick={() => setAsking(false)}>Keep editing</Button>
              </div>
            )}
            <DialogDescription className="text-sm text-zinc-400">{TABS[shown].blurb}</DialogDescription>
            {TABS[shown].body()}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
