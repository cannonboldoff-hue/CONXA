import { redirect } from 'next/navigation'

// Billing is a section of Usage & billing.
export default function Route() {
  redirect('/usage#billing')
}
