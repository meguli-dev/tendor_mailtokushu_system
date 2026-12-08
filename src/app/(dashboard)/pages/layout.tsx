import { Suspense } from 'react'
import { PagesTabs } from '@/components/pages/tabs'

export default function PagesLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Suspense fallback={<div className="mb-4 h-[41px] border-b" />}><PagesTabs /></Suspense>
      {children}
    </>
  )
}
