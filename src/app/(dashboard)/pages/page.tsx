'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Loader2, Pencil, Plus, RefreshCw, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CustomerPicker } from '@/components/pages/customer-picker'
import { api, fmtDateTime, StatusBadge, Steps, useMe } from '@/components/pages/shared'
import type { CustomerHit, SheetStatus } from '@/lib/dp/service'

interface CompanyRow {
  id: number; name: string; note: string | null; updated_at: string; store_count: number
  sheets: Array<{ id: number; name: string; status: SheetStatus }>
}
interface SyncStatus { customers: { count: number; synced_at: string | null }; sets: { count: number; synced_at: string | null } }

export default function PagesHome() {
  const router = useRouter()
  const me = useMe()
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<CompanyRow[] | null>(null)
  const [sync, setSync] = useState<SyncStatus | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [creating, setCreating] = useState(false)

  const load = useCallback(async (query = '') => {
    setRows(await api<CompanyRow[]>(`/api/pages/companies${query ? `?q=${encodeURIComponent(query)}` : ''}`).catch(() => []))
  }, [])
  useEffect(() => {
    load()
    api<SyncStatus>('/api/pages/sync', { silent: true }).then(setSync).catch(() => {})
  }, [load])

  async function runImport() {
    setSyncing(true)
    const t = toast.loading('Bカートの既存の専用ページを取り込んでいます（Bカートには書き込みません）')
    try {
      const r = await api<{ pages: number; sets: number; skipped: number; errors: string[] }>('/api/pages/import', { method: 'POST', json: {} })
      toast.success(`取り込みました（ページ ${r.pages}件・セット ${r.sets}件、取り込み済み ${r.skipped}件）${r.errors.length ? `。失敗 ${r.errors.length}件` : ''}`, { id: t })
      await load()
    } catch { toast.dismiss(t) } finally { setSyncing(false) }
  }

  async function runSync() {
    setSyncing(true)
    const t = toast.loading('Bカートから会員と商品を取り込んでいます（3〜4分）')
    try {
      const r = await api<{ status: SyncStatus; customers: number; sets: number }>('/api/pages/sync', { method: 'POST', json: { target: 'all' } })
      setSync(r.status)
      toast.success(`取り込みました（会員 ${r.customers.toLocaleString()}件・商品セット ${r.sets.toLocaleString()}件）`, { id: t })
    } catch { toast.dismiss(t) } finally { setSyncing(false) }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">専用ページ</h1>
          <Steps current={1} />
        </div>
        <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" />ページグループを追加</Button>
      </div>

      <div className="flex gap-2 rounded-lg border bg-background p-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load(q.trim())} placeholder="ページグループ名・ページ名・会員名・会員IDで探す" />
        <Button variant="outline" onClick={() => load(q.trim())}><Search className="h-4 w-4" /></Button>
      </div>

      <div className="rounded-lg border bg-background">
        {rows === null && <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
        {rows?.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">専用ページがまだありません。「ページグループを追加」から始めてください。</p>}
        {rows?.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-3 last:border-b-0 hover:bg-muted/40">
            <Link href={`/pages/companies/${c.id}`} className="min-w-[200px] flex-1">
              <div className="font-medium hover:underline">{c.name}</div>
              <div className="text-xs text-muted-foreground">見せる会員 {c.store_count}・更新 {fmtDateTime(c.updated_at)}</div>
            </Link>
            <div className="flex flex-col items-end gap-1">
              {c.sheets.length === 0 && <span className="text-xs text-muted-foreground">専用ページなし</span>}
              {c.sheets.map((s) => (
                <Link key={s.id} href={`/pages/sheets/${s.id}`} title="このページを修正する"
                  className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs hover:bg-background hover:underline">
                  <Pencil className="h-3 w-3 text-muted-foreground" /><span className="max-w-[260px] truncate">{s.name}</span><StatusBadge status={s.status} />
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          Bカートの写し: 会員 {sync?.customers.count.toLocaleString() ?? '-'}件（{fmtDateTime(sync?.customers.synced_at) || '未取り込み'}）・
          商品セット {sync?.sets.count.toLocaleString() ?? '-'}件（{fmtDateTime(sync?.sets.synced_at) || '未取り込み'}）
        </span>
        {me?.can_apply && (
          <Button variant="ghost" size="sm" onClick={runSync} disabled={syncing}>
            {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}Bカートから取り込む
          </Button>
        )}
        {me?.can_apply && (
          <Button variant="ghost" size="sm" onClick={runImport} disabled={syncing} title="まだ中間DBに無い既存の専用ページを取り込む">
            既存の専用ページを取り込む
          </Button>
        )}
      </div>

      <CreateCompanyDialog open={creating} onOpenChange={setCreating} onCreated={(id) => router.push(`/pages/companies/${id}`)} />
    </div>
  )
}

function CreateCompanyDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (v: boolean) => void; onCreated: (id: number) => void }) {
  const [name, setName] = useState('')
  const [stores, setStores] = useState<CustomerHit[]>([])
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      const c = await api<{ id: number }>('/api/pages/companies', { method: 'POST', json: { name, customer_ids: stores.map((s) => s.id) } })
      toast.success('ページグループを追加しました')
      onOpenChange(false); setName(''); setStores([])
      onCreated(c.id)
    } catch { /* toast済み */ } finally { setSaving(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>ページグループを追加</DialogTitle>
          <DialogDescription>ページグループ名（企業名など）を入れて、専用ページを見せる容器ナビの会員を選びます。会員はあとから追加できます。</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <label className="text-sm font-medium">ページグループ名</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="例: 株式会社〇〇" />
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium">見せる会員（容器ナビのログイン）</label>
            <CustomerPicker selected={stores} onChange={(v) => { setStores(v); if (!name && v[0]?.comp_name) setName(v[0].comp_name) }} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>やめる</Button>
          <Button onClick={save} disabled={!name.trim() || saving}>{saving && <Loader2 className="h-4 w-4 animate-spin" />}登録する</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
