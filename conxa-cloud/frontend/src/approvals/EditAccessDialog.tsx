'use client'

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { changePersonAccess, removeAdmin, type PersonV2 } from '@/api/adminApi'
import { AccessSelect } from '@/components/admin/AccessSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { errorMessage } from '@/lib/apiBase'
import { canSubmit, changeSentence, withBuildInRun } from '@/approvals/accessRules'

type Group = { group_id: string; name: string }

export function EditAccessDialog({ person, groups, onClose }: { person: PersonV2 | null; groups: Group[]; onClose: () => void }) {
  // Remount per person so the form starts from their current access.
  return (
    <Dialog open={!!person} onOpenChange={(o) => { if (!o) onClose() }}>
      {person && <EditBody key={person.email} person={person} groups={groups} onClose={onClose} />}
    </Dialog>
  )
}

function EditBody({ person, groups, onClose }: { person: PersonV2; groups: Group[]; onClose: () => void }) {
  const qc = useQueryClient()
  // An admin holds every group, so removing admin rights starts from nothing: pick what they keep.
  const demote = person.is_admin
  const [run, setRun] = useState(demote ? [] : person.run_groups)
  const [build, setBuild] = useState(demote ? [] : person.build_groups)
  const names = Object.fromEntries(groups.map((g) => [g.group_id, g.name]))
  const first = person.first_name || person.email
  const before = demote ? { run: [], build: [] } : { run: person.run_groups, build: person.build_groups }
  const after = { run: withBuildInRun(run, build), build }
  const sentence = changeSentence({ first, before, after, names })
  const removes = !demote && /no longer/.test(sentence)
  const save = useMutation({
    mutationFn: () => {
      const body = { run_groups: after.run, build_groups: after.build, confirm_text: sentence }
      return demote ? removeAdmin(person.email, body) : changePersonAccess(person.email, body)
    },
    onSuccess: () => {
      toast.success(demote ? `Saved. ${first} is no longer an admin.` : `Saved. ${first}’s access is updated.`)
      qc.invalidateQueries({ queryKey: ['people'] })
      onClose()
    },
  })
  const title = `${person.first_name} ${person.last_name}`.trim() || person.email
  return (
    <DialogContent className="max-w-xl border-white/10 bg-[#0d0f12] sm:max-w-xl">
      <DialogTitle className="text-base font-semibold text-zinc-50">{title}</DialogTitle>
      <DialogDescription className={demote ? 'text-sm text-zinc-300' : 'sr-only'}>
        {demote ? 'They stop being an admin and are signed out right away. Choose what they can still run and build.' : 'Change which groups this person can run and build.'}
      </DialogDescription>
      <div className="grid gap-5 sm:grid-cols-2">
        <AccessSelect label="Run workflows" help="None means no workflows on their computer and no Chat tab." groups={groups} value={after.run} locked={build} lockedNote="also builds" onChange={setRun} />
        <AccessSelect label="Build workflows" help="None means the Builder tab stays hidden in Conxa for them." groups={groups} value={build} onChange={(b) => { setBuild(b); setRun(withBuildInRun(run, b)) }} />
      </div>
      <p className="min-h-5 text-sm text-zinc-300" aria-live="polite">{sentence}</p>
      {save.isError && <p role="alert" className="text-sm text-red-300">{errorMessage(save.error)}</p>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" className="min-h-11 sm:min-h-8" onClick={onClose}>Cancel</Button>
        <Button
          variant={removes ? 'outline' : 'default'}
          disabled={!sentence || !canSubmit(run, build) || save.isPending}
          className={removes ? 'min-h-11 border-red-500/30 text-red-300 sm:min-h-8' : 'min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8'}
          onClick={() => save.mutate()}
        >
          {save.isPending ? 'Saving…' : demote ? 'Remove admin rights' : removes ? 'Remove access and save' : 'Save changes'}
        </Button>
      </div>
    </DialogContent>
  )
}
