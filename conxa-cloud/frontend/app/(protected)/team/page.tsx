import { redirect } from 'next/navigation'

// The Team page moved into People.
export default function Route() {
  redirect('/people')
}
