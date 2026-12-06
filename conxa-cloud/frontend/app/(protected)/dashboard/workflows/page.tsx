import { redirect } from 'next/navigation'

// Workflows have their own page.
export default function Route() {
  redirect('/workflows')
}
