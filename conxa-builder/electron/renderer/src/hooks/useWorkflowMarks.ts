import { useQuery } from '@tanstack/react-query'
import { workflowMarks } from '@/api/workflowsApi'

/** Which workflows this person pinned or archived (kept on this computer only). */
export function useWorkflowMarks() {
  const q = useQuery({ queryKey: ['workflow-marks'], queryFn: workflowMarks, retry: false })
  return { pinned: new Set(q.data?.pinned ?? []), archived: new Set(q.data?.archived ?? []) }
}
