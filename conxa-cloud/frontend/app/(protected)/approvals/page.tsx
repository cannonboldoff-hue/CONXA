import { redirect } from 'next/navigation'

// "Approvals" is now People: this page is where an admin adds people and sets what they can reach.
export default function Route() {
  redirect('/people')
}
