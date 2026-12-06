import { redirect } from 'next/navigation'

// The Team page moved into Approvals.
export default function Route() {
  redirect('/approvals')
}
