'use client'

import { PageHeader } from '@/components/layout/PageHeader'
import { AddPersonForm } from '@/approvals/AddPersonForm'
import { PeopleList } from '@/approvals/PeopleList'

export function ApprovalsPage() {
  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title="Approvals" description="Bring a new person in, with exactly the access you choose." />
      <div className="grid gap-8 px-4 py-6 sm:px-6 lg:grid-cols-2 lg:gap-0 lg:divide-x lg:divide-white/8">
        <div className="lg:pr-8"><AddPersonForm /></div>
        <div className="lg:pl-8"><PeopleList /></div>
      </div>
    </div>
  )
}
