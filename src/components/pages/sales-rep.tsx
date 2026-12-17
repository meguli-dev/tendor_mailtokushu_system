'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { api, selectClass, useMe } from '@/components/pages/shared'
import type { listReps } from '@/lib/org/reps'
import type { orgDetail } from '@/lib/org/service'
import { cn } from '@/lib/utils'

type Detail = Awaited<ReturnType<typeof orgDetail>>
/** 画面の中だけで使う値。該当なし（空文字）と、まだ選んでいない、を分けるため */
const NONE = '__none__'
export const repLabel = (v: string | null) => (v === null ? '未入力' : v === '' ? '該当なし' : v)

/** 営業担当を選ぶ欄。value: null = まだ選んでいない / '' = 該当なし */
export function RepSelect({ value, reps, onChange, className }: { value: string | null; reps: string[]; onChange: (v: string | null) => void; className?: string }) {
  return (
    <select aria-label="営業担当" className={cn(selectClass, 'h-8 w-44', className)} value={value === null ? '' : value === '' ? NONE : value} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value === NONE ? '' : e.target.value)}>
      <option value="">選んでください</option>
      {reps.map((r) => <option key={r} value={r}>{r}</option>)}
      <option value={NONE}>該当なし</option>
    </select>
  )
}

/** 企業の画面：営業担当を見る・決める。本部の下の企業は、本部の担当になる */
export function RepSetter({ orgId, sales, isHq, onSaved }: { orgId: number; sales: Detail['sales']; isHq: boolean; onSaved: (d: Detail) => void }) {
  const me = useMe()
  const [editing, setEditing] = useState(false)
  const [pick, setPick] = useState<string | null>(sales.rep ?? (sales.in_bcart.length === 1 ? sales.in_bcart[0] : null))
  const [busy, setBusy] = useState(false)

  async function save(rep: string) {
    setBusy(true)
    const t = toast.loading('営業担当を入れています')
    try {
      const r = await api<{ message: string; detail: Detail }>(`/api/pages/orgs/${orgId}/rep`, { method: 'POST', json: { rep }, silent: true })
      toast.success(`営業担当を「${repLabel(rep)}」にしました${r.message ? `。${r.message}` : ''}`, { id: t, duration: 8000 })
      setEditing(false); onSaved(r.detail)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'できませんでした', { id: t }) } finally { setBusy(false) }
  }

  if (sales.from_hq) return (
    <p className="text-sm text-muted-foreground">営業担当：<span className="text-foreground">{repLabel(sales.rep)}</span><span className="ml-2 text-xs">（<Link href={`/pages/orgs/${sales.root.id}`} className="underline">本部「{sales.root.name}」</Link>で決めます）</span></p>
  )
  return (
    <div className="space-y-1 text-sm">
      {editing ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-3">
          <span>営業担当</span>
          <RepSelect value={pick} reps={sales.reps} onChange={setPick} />
          <Button size="sm" disabled={busy || pick === null} onClick={() => save(pick!)}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}決める</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>やめる</Button>
          <span className="w-full text-xs text-muted-foreground">{isHq ? `この本部の下の企業・店舗すべて（会員 ${sales.members}件）の担当になります。` : `この企業の会員 ${sales.members}件の担当になります。`}容器ナビの「親会員ID」の欄にも入ります。</span>
        </div>
      ) : (
        <p className="text-muted-foreground">
          営業担当：<span className={cn('text-foreground', sales.rep === null && 'font-medium text-amber-700')}>{repLabel(sales.rep)}</span>
          {sales.rep === null && sales.in_bcart.length > 1 && <span className="ml-2 text-xs">容器ナビでは {sales.in_bcart.join('・')} に分かれています。1人に決めてください</span>}
          <button className="ml-3 underline underline-offset-2 hover:text-foreground" onClick={() => setEditing(true)}>{sales.rep === null ? '担当を決める' : '担当を変える'}</button>
        </p>
      )}
      {!editing && sales.rep !== null && sales.differs > 0 && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-amber-800 dark:text-amber-300">
          容器ナビの「親会員ID」が、この担当と違う会員が {sales.differs}件あります。
          {me?.role === 'admin' && sales.writable > 0 && <button disabled={busy} className="underline" onClick={() => save(sales.rep!)}>容器ナビに入れる（{sales.writable}件）</button>}
          {sales.testing && sales.writable < sales.differs && <span className="text-muted-foreground">試験中のため、容器ナビに入れられるのは試験用の会員だけです。</span>}
        </p>
      )}
    </div>
  )
}

/** 営業担当の名前の追加・削除（管理者だけ）。名前は容器ナビの代理店から選ぶ */
export function SalesReps() {
  const me = useMe()
  const [d, setD] = useState<Awaited<ReturnType<typeof listReps>> | null>(null)
  const [name, setName] = useState('')
  const admin = me?.role === 'admin'
  useEffect(() => { if (admin) api<Awaited<ReturnType<typeof listReps>>>('/api/pages/reps', { silent: true }).then(setD).catch(() => {}) }, [admin])
  if (!admin || !d) return null
  const post = async (action: 'add' | 'remove', n: string) => { try { setD(await api('/api/pages/reps', { method: 'POST', json: { action, name: n } })); setName('') } catch { /* toast済み */ } }
  return (
    <details className="rounded-lg border bg-background px-4 py-3 text-sm">
      <summary className="cursor-pointer text-muted-foreground">営業担当の名前（{d.reps.join('・') || 'なし'}）</summary>
      <div className="mt-3 space-y-3">
        <div className="flex flex-wrap gap-2">{d.reps.map((r) => <span key={r} className="inline-flex items-center gap-2 rounded-full border px-3 py-1">{r}<button className="text-xs text-muted-foreground underline" onClick={() => post('remove', r)}>外す</button></span>)}</div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="追加する担当" className={cn(selectClass, 'h-8 w-56')} value={name} onChange={(e) => setName(e.target.value)}><option value="">容器ナビの代理店から選ぶ</option>{d.candidates.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <Button size="sm" variant="outline" disabled={!name} onClick={() => post('add', name)}>担当に追加</Button>
        </div>
        <p className="text-xs text-muted-foreground">新しい担当は、先に容器ナビで代理店として登録すると、ここに出ます（朝の読み込みのあと）。</p>
      </div>
    </details>
  )
}
