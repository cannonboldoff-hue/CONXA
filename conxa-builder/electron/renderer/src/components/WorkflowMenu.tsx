import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { updateWorkflow } from '@/api/workflowsApi'
import { MenuItem } from '@/components/GroupAuthWizard'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { Archive, MoreHorizontal, Pencil, Pin, PinOff } from 'lucide-react'
import { workflowArchive, workflowPin } from '@/api/workflowsApi'
import { useWorkflowMarks } from '@/hooks/useWorkflowMarks'

/** The sidebar's "…" menu on a workflow row: Pin, Rename and Archive (Delete for good lives in Settings → Archived). */
export function WorkflowMenu({ workflowId, workflowName, className }: { workflowId: string; workflowName: string; className?: string }) {
  const { pinned } = useWorkflowMarks()
  const isPinned = pinned.has(workflowId)
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['workflows'] })
    qc.invalidateQueries({ queryKey: ['groups'] })
    qc.invalidateQueries({ queryKey: ['group'] })
  }

  const renameMut = useMutation({
    mutationFn: () => updateWorkflow(workflowId, { name: renameValue.trim() }),
    onSuccess: () => {
      setRenaming(false)
      refresh()
    },
    onError: (e) => toast.error((e as Error).message),
  })

  const marks = (data: unknown) => qc.setQueryData(['workflow-marks'], data)
  const pin = useMutation({
    mutationFn: () => workflowPin(workflowId, !isPinned),
    onSuccess: marks,
    onError: (e) => toast.error((e as Error).message),
  })
  const archive = useMutation({
    mutationFn: (archived: boolean) => workflowArchive(workflowId, archived),
    onSuccess: (data, archived) => {
      marks(data)
      if (!archived) return
      if (pathname === `/w/${workflowId}`) navigate('/new')
      toast('Workflow archived. Find it in Settings → Archived.', { action: { label: 'Undo', onClick: () => archive.mutate(false) } })
    },
    onError: (e) => toast.error((e as Error).message),
  })

  const canSave = !!renameValue.trim() && renameValue.trim() !== workflowName && !renameMut.isPending

  return (
    <>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={`Options for ${workflowName}`}
            className={cn('text-[#8e8e8e] hover:text-[#e8e6e3] aria-expanded:opacity-100', className)}
          >
            <MoreHorizontal className="size-3.5" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-44 p-1">
          <MenuItem icon={isPinned ? <PinOff /> : <Pin />} onSelect={() => { setMenuOpen(false); pin.mutate() }}>
            {isPinned ? 'Unpin' : 'Pin'}
          </MenuItem>
          <MenuItem icon={<Pencil />} onSelect={() => { setMenuOpen(false); setRenameValue(workflowName); setRenaming(true) }}>
            Rename workflow
          </MenuItem>
          <MenuItem icon={<Archive />} onSelect={() => { setMenuOpen(false); archive.mutate(true) }}>
            Archive
          </MenuItem>
        </PopoverContent>
      </Popover>

      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent className="border-white/10 bg-[#0d0f12] text-zinc-100">
          <DialogHeader><DialogTitle className="text-white">Rename workflow</DialogTitle></DialogHeader>
          <form
            className="space-y-4 pt-2"
            onSubmit={(e) => { e.preventDefault(); if (canSave) renameMut.mutate() }}
          >
            <Input autoFocus value={renameValue} onChange={(e) => setRenameValue(e.target.value)} className="border-white/10 bg-white/5 text-zinc-100" />
            <Button type="submit" className="w-full" disabled={!canSave}>Save</Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
