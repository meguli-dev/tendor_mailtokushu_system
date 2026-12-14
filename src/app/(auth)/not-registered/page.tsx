import { headers } from 'next/headers'
import { accessEmail } from '@/lib/auth/session'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export const dynamic = 'force-dynamic'

// メール認証は通ったが、利用者として登録のないメールアドレスだった人に見せる画面
export default async function NotRegisteredPage() {
  const email = await accessEmail((await headers()).get('cf-access-jwt-assertion'))

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/50 p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-xl">このメールアドレスは登録されていません</CardTitle>
          <CardDescription>業務ポータルを使うには、利用者としての登録が必要です。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {email && (
            <p className="rounded-md bg-muted px-3 py-2 text-center break-all">{email}</p>
          )}
          <p>入力したメールアドレスに間違いがないか確認してください。合っている場合は、管理者に登録を依頼してください。</p>
          <a
            href="/cdn-cgi/access/logout"
            className="block w-full rounded-md bg-primary px-4 py-2 text-center font-medium text-primary-foreground"
          >
            別のメールアドレスで入り直す
          </a>
        </CardContent>
      </Card>
    </div>
  )
}
