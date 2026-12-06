import { redirect } from 'next/navigation'

// The Healing page is gone; its numbers live on each workflow and in Fleet.
export default function Route() {
  redirect('/dashboard')
}
