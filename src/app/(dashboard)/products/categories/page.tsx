'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, EyeOff, Loader2, Pencil, Plus, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, fmtDateTime, useMe } from '@/components/pages/shared'
import type { listCategories } from '@/lib/dp/categories'

type Data = Awaited<ReturnType<typeof listCategories>>
type Cat = Data['categories'][number]
interface Form { id: number | null; name: string; parent: Cat | null; visible: boolean; cat: Cat | null }

const norm = (s: string) => s.normalize('NFKC').toLowerCase()

/** カテゴリの管理。正は容器ナビ（Bカート）で、ここからの追加・変更はそのまま容器ナビに入る */
export default function CategoriesPage() {
  const me = useMe()
  const admin = me?.role === 'admin'
  const [data, setData] = useState<Data | null>(null)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<Set<number>>(new Set())
  const [form, setForm] = useState<Form | null>(null)
  const [busy, setBusy] = useState<'save' | 'refresh' | null>(null)
  const load = useCallback(() => api<Data>('/api/pages/categories').then(setData).catch(() => {}), [])
  useEffect(() => { load() }, [load])

  const tree = useMemo(() => {
    const kids = new Map<number | null, Cat[]>()
    const total = new Map<number, number>()
    if (!data) return { kids, total }
    for (const c of data.categories) { const k = c.parent_id; kids.set(k, [...(kids.get(k) ?? []), c]) }
    for (const list of kids.values()) list.sort((a, b) => a.name.localeCompare(b.name, 'ja'))
    // 下のカテゴリも含めた通常商品の数
    const sum = (c: Cat): number => { const n = c.products + (kids.get(c.id) ?? []).reduce((s, k) => s + sum(k), 0); total.set(c.id, n); return n }
    for (const c of kids.get(null) ?? []) sum(c)
    return { kids, total }
  }, [data])
  const words = norm(q).split(/\s+/).filter(Boolean)
  const hits = useMemo(() => (data && words.length
    ? data.categories.filter((c) => words.every((w) => norm(c.path).includes(w))).sort((a, b) => a.path.localeCompare(b.path, 'ja')).slice(0, 200)
    : null), [data, words.join(' ')]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: number) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const canEdit = (c: Cat) => admin && !c.dedicated && (!data?.test_mode || c.created_here)

  async function refresh() {
    setBusy('refresh')
    try { await api('/api/pages/categories', { method: 'POST', json: { action: 'refresh' } }); toast.success('容器ナビから取り込み直しました'); await load() } catch { /* api が知らせる */ } finally { setBusy(null) }
  }
  async function save() {
    if (!form) return
    setBusy('save')
    try {
      if (form.id) await api(`/api/pages/categories/${form.id}`, { method: 'PATCH', json: { name: form.name, visible: form.visible } })
      else await api('/api/pages/categories', { method: 'POST', json: { name: form.name, parent_id: form.parent?.id ?? null, visible: form.visible } })
      toast.success(form.id ? 'カテゴリを変更しました' : 'カテゴリを追加しました')
      if (form.parent) setOpen((s) => new Set(s).add(form.parent!.id))
      setForm(null)
      await load()
    } catch { /* api が知らせる */ } finally { setBusy(null) }
  }

  const Row = ({ c, depth, showPath }: { c: Cat; depth: number; showPath?: boolean }) => {
    const kids = tree.kids.get(c.id) ?? []
    const isOpen = open.has(c.id)
    return (
      <>
        <div className="flex items-center gap-2 border-b px-3 py-1.5 text-sm last:border-b-0 hover:bg-muted/40" style={{ paddingLeft: 12 + depth * 22 }}>
          {!showPath && (kids.length
            ? <button type="button" onClick={() => toggle(c.id)} className="rounded p-0.5 hover:bg-muted" aria-label={isOpen ? '閉じる' : '開く'}>{isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button>
            : <span className="w-5" />)}
          <span className={`min-w-0 flex-1 truncate ${c.visible ? '' : 'text-muted-foreground'}`}>
            {showPath ? c.path : c.name}
            {!showPath && kids.length > 0 && <span className="ml-1.5 text-xs text-muted-foreground">（下に {kids.length}）</span>}
          </span>
          {!c.visible && <span className="flex items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-xs text-muted-foreground"><EyeOff className="h-3 w-3" />非表示</span>}
          {c.dedicated && <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">専用ページ用</span>}
          {c.created_here && <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">ここから追加</span>}
          <span className="w-20 text-right text-xs text-muted-foreground">{(tree.total.get(c.id) ?? c.products) ? `${(tree.total.get(c.id) ?? c.products).toLocaleString()}商品` : ''}</span>
          {admin && !c.dedicated && <Button variant="ghost" size="sm" className="h-7 px-2" title="この下にカテゴリを追加" onClick={() => setForm({ id: null, name: '', parent: c, visible: false, cat: null })}><Plus className="h-4 w-4" /></Button>}
          {canEdit(c) && <Button variant="ghost" size="sm" className="h-7 px-2" title="変更" onClick={() => setForm({ id: c.id, name: c.name, parent: null, visible: c.visible, cat: c })}><Pencil className="h-4 w-4" /></Button>}
        </div>
        {!showPath && isOpen && kids.map((k) => <Row key={k.id} c={k} depth={depth + 1} />)}
      </>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">カテゴリ</h1>
          <p className="text-sm text-muted-foreground">容器ナビのカテゴリです。ここで追加・変更すると、そのまま容器ナビに入ります。</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={refresh} disabled={!!busy}>{busy === 'refresh' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}容器ナビから取り込み直す</Button>
          {admin && <Button onClick={() => setForm({ id: null, name: '', parent: null, visible: false, cat: null })}><Plus className="h-4 w-4" />いちばん上にカテゴリを追加</Button>}
        </div>
      </div>

      {data?.test_mode && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm">テスト中です。追加したカテゴリは非表示で作られ、変更できるのは、ここから追加したカテゴリだけです。</p>
      )}

      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="カテゴリ名で探す（例: シーピー 米飯）" />

      <div className="rounded-lg border bg-background">
        {!data && <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
        {hits && hits.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">見つかりませんでした。</p>}
        {hits?.map((c) => <Row key={c.id} c={c} depth={0} showPath />)}
        {data && !hits && (tree.kids.get(null) ?? []).map((c) => <Row key={c.id} c={c} depth={0} />)}
      </div>
      {data && (
        <p className="text-xs text-muted-foreground">
          {data.categories.length.toLocaleString()}カテゴリ・取り込んだ日時 {fmtDateTime(data.synced_at)}・商品の数は通常商品（下のカテゴリを含む）・カテゴリの削除は容器ナビの管理画面で行います
        </p>
      )}

      <Dialog open={!!form} onOpenChange={(o) => { if (!o) setForm(null) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{form?.id ? 'カテゴリを変更' : 'カテゴリを追加'}</DialogTitle></DialogHeader>
          {form && (
            <div className="space-y-3">
              <div className="text-sm">
                <span className="text-muted-foreground">場所：</span>
                {form.id ? (form.cat?.path ?? '') : form.parent ? `${form.parent.path} の下` : 'いちばん上'}
              </div>
              <div className="space-y-1">
                <Label>カテゴリ名</Label>
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例: BFNたわら" />
              </div>
              {data?.test_mode ? (
                <p className="text-xs text-muted-foreground">テスト中なので、容器ナビでは非表示のままです。</p>
              ) : (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={form.visible} onChange={(e) => setForm({ ...form, visible: e.target.checked })} />
                  容器ナビに表示する
                </label>
              )}
              <p className="text-xs text-muted-foreground">保存すると、容器ナビ（Bカート）に{form.id ? '反映されます' : 'カテゴリが作られます。業務ポータルからは削除できません'}。</p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)}>閉じる</Button>
            <Button onClick={save} disabled={!!busy || !form?.name.trim()}>{busy === 'save' && <Loader2 className="h-4 w-4 animate-spin" />}{form?.id ? '変更を保存' : '追加する'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
