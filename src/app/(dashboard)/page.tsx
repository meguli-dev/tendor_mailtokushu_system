import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Plus, Mail } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { NewsletterList } from '@/components/newsletter/newsletter-list'
import type { Newsletter } from '@/types'

export default async function DashboardPage() {
  const supabase = await createClient()

  const { data: newsletters } = await supabase
    .from('newsletters')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(10)

  // 特集ページは機能が出来上がっていないので12/15に外した（一覧と作成ボタン）

  return (
    <div className="space-y-8">
      <div className="flex gap-4">
        <Button asChild>
          <Link href="/newsletter/new">
            <Plus className="mr-1 h-4 w-4" />
            メルマガ作成
          </Link>
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Mail className="h-5 w-5" />
            最近のメルマガ
          </CardTitle>
        </CardHeader>
        <CardContent>
          <NewsletterList newsletters={(newsletters as Newsletter[]) || []} />
        </CardContent>
      </Card>
    </div>
  )
}
