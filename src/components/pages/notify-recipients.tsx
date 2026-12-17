'use client'

import { useEffect, useState } from 'react'
import { Mail, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, useMe } from '@/components/pages/shared'

interface Data { recipients: Array<{ email: string; new_member: boolean; price_change: boolean }>; can_send: boolean; from: string }

/** 通知メールを受け取る人（追加・外すは管理者） */
export function NotifyRecipients() {
  const me = useMe()
  const admin = me?.role === 'admin'
  const [d, setD] = useState<Data | null>(null)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { api<Data>('/api/pages/notify', { silent: true }).then(setD).catch(() => {}) }, [])
  if (!d) return null

  const post = async <T,>(json: unknown) => {
    setBusy(true)
    try { return await api<T>('/api/pages/notify', { method: 'POST', json }) } catch { return null } finally { setBusy(false) }
  }
  const add = async () => {
    if (!email.trim()) return
    const r = await post<Data>({ action: 'add', email })
    if (r) { setD(r); setEmail(''); toast.success('通知先を追加しました') }
  }
  const remove = async (e: string) => { const r = await post<Data>({ action: 'remove', email: e }); if (r) setD(r) }
  const setKind = async (e: string, kind: 'new_member' | 'price_change', on: boolean) => { const r = await post<Data>({ action: 'kind', email: e, kind, on }); if (r) setD(r) }
  const test = async () => { const r = await post<{ sent: number }>({ action: 'test' }); if (r) toast.success(`テストメールを${r.sent}件送りました`) }

  return (
    <section className="space-y-2">
      <h2 className="flex items-center gap-1.5 font-semibold"><Mail className="h-4 w-4" />通知メールを受け取る人</h2>
      <p className="text-xs text-muted-foreground">チェックを入れたお知らせが届きます。新しい会員は毎朝6時、価格の変更は1時間ごと（容器ナビの管理画面で直接変えた分は翌朝）に、変わったときだけ送ります。はじめて登録した価格では送りません。</p>
      <div className="space-y-3 rounded-lg border bg-background p-4">
        {d.recipients.length === 0 && <p className="text-sm text-muted-foreground">まだ誰も入っていません。入るまでメールは送られません。</p>}
        {d.recipients.length > 0 && (
          <div className="space-y-1.5">
            {d.recipients.map((r) => (
              <span key={r.email} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border px-3 py-1.5 text-sm">
                <span className="min-w-[200px] flex-1">{r.email}</span>
                {([['new_member', '新しい会員'], ['price_change', '価格の変更']] as const).map(([k, label]) => (
                  <label key={k} className="flex items-center gap-1.5"><input type="checkbox" checked={r[k]} disabled={busy || !admin} onChange={(e) => setKind(r.email, k, e.target.checked)} />{label}</label>
                ))}
                {admin && <button aria-label={`${r.email} を外す`} disabled={busy} className="text-muted-foreground hover:text-foreground" onClick={() => remove(r.email)}><X className="h-3.5 w-3.5" /></button>}
              </span>
            ))}
          </div>
        )}
        {admin && (
          <div className="flex flex-wrap gap-2">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder="メールアドレス" className="h-9 max-w-xs" />
            <Button variant="outline" disabled={busy || !email.trim()} onClick={add}>通知先を追加</Button>
            {d.recipients.length > 0 && <Button variant="ghost" disabled={busy || !d.can_send} onClick={test}>テストメールを送る</Button>}
          </div>
        )}
        {!d.can_send && <p className="text-xs text-amber-700">メール送信の設定がまだのため、今は送られません。</p>}
      </div>
    </section>
  )
}
