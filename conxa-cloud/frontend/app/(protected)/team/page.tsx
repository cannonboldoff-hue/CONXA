import { redirect } from 'next/navigation'

// The Team page became People.
export default function TeamRoute() {
  redirect('/people')
}
