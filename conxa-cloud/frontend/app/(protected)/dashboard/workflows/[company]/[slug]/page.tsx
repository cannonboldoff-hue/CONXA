import { redirect } from 'next/navigation'

// The workflow page moved under Workflows; "-" means "find its group for me".
export default async function Route({ params, searchParams }: { params: Promise<{ company: string; slug: string }>; searchParams: Promise<{ range?: string }> }) {
  const { slug } = await params
  const { range } = await searchParams
  redirect(`/workflows/-/${slug}${range ? `?range=${encodeURIComponent(range)}` : ''}`)
}
