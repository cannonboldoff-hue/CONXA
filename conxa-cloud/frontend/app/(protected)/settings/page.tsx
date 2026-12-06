import { redirect } from 'next/navigation'

// Settings is now a pop-up.
export default function Route() {
  redirect('/dashboard?settings=account')
}
