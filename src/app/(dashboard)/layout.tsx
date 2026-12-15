import { Sidebar } from '@/components/layout/sidebar'
import { envLabel } from '@/lib/dp/scope'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // 外部営業（portal_role=sales）にはメンバー画面だけを表示する（アクセス自体はmiddlewareで遮断）
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const salesOnly = user?.app_metadata?.portal_role === 'sales'

  return (
    <div className="flex min-h-screen bg-muted/30">
      <Sidebar salesOnly={salesOnly} envLabel={envLabel()} />
      <main className="min-w-0 flex-1 px-6 py-6">
        <div className="mx-auto max-w-7xl">{children}</div>
      </main>
    </div>
  )
}
