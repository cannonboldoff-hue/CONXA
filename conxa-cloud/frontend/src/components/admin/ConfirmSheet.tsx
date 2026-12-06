'use client'

import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  sentence: ReactNode
  confirmLabel: string
  destructive?: boolean
  pending?: boolean
  error?: string | null
  onConfirm: () => void
}

/** A confirmation is always a sentence that names who and what, never a browser dialog. */
export function ConfirmSheet({ open, onOpenChange, title, sentence, confirmLabel, destructive, pending, error, onConfirm }: Props) {
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!pending) onOpenChange(v) }}>
      <DialogContent role="alertdialog" showCloseButton={false} className="max-w-md border-white/10 bg-[#0d0f12]">
        <DialogTitle className="text-base font-semibold text-zinc-50">{title}</DialogTitle>
        <DialogDescription asChild>
          <div className="text-sm leading-relaxed text-zinc-300">{sentence}</div>
        </DialogDescription>
        {error ? <p role="alert" className="text-sm text-red-300">{error}</p> : null}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" className="min-h-11 sm:min-h-8" disabled={pending} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            variant={destructive ? 'outline' : 'default'}
            className={destructive ? 'min-h-11 border-red-500/30 text-red-300 sm:min-h-8' : 'min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8'}
            disabled={pending}
            onClick={onConfirm}
          >
            {pending ? `${confirmLabel}…` : confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
