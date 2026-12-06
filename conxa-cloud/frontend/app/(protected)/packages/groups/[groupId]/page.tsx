import { redirect } from 'next/navigation'

// Group pages moved under Workflows.
export default async function Route({ params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params
  redirect(`/workflows/${groupId}`)
}
