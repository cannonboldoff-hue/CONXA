import { redirect } from 'next/navigation'

// The workflow page moved under Workflows.
export default async function Route({ params }: { params: Promise<{ groupId: string; skillSlug: string }> }) {
  const { groupId, skillSlug } = await params
  redirect(`/workflows/${groupId}/${skillSlug}?tab=versions`)
}
