import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { APPS_KEY } from '@/store/applicationsStore'

export const workflowIdOf = (threadId: string) => threadId.replace(/^wf:/, '')

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e))

export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

// A table column's id in everyday words ("first_name" → "first name").
export const columnWords = (c: string) => c.replace(/_/g, ' ')

// One line for the summary of what a test ran with: a long value or a whole table is cut, never pasted in full.
export const shortValue = (v: string) => {
  const one = v.replace(/\s+/g, ' ').trim()
  return one.length > 80 ? `${one.slice(0, 77)}… (${v.length.toLocaleString()} characters)` : one
}

/** Run a command; say so if it fails, and refresh what the shell shows either way. */
export function useAction(threadId: string) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      toast.error(errMsg(e))
    } finally {
      setBusy(false)
      const wf = workflowIdOf(threadId)
      qc.invalidateQueries({ queryKey: ['lifecycle', wf] })
      qc.invalidateQueries({ queryKey: ['lifecycles'] })
      qc.invalidateQueries({ queryKey: ['workflows'] })
      void qc.invalidateQueries({ queryKey: APPS_KEY })   // and its apps are now this person's to sign in to
      qc.invalidateQueries({ queryKey: ['my-workflows'] })   // Approve puts the workflow on this computer: its list is 5 minutes stale otherwise (EZ-35)
    }
  }
  return { busy, run }
}
