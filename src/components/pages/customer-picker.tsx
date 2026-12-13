'use client'

import { useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { CustomerHit } from '@/lib/dp/service'
import { api } from './shared'

/** Bカートの会員（店舗）を店舗名・企業名・電話番号・会員IDで探して選ぶ */
export function CustomerPicker({ selected, onChange, exclude = [] }: {
  selected: CustomerHit[]
  onChange: (v: CustomerHit[]) => void
  exclude?: number[]
}) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<CustomerHit[] | null>(null)
  const [loading, setLoading] = useState(false)
  const ids = new Set(selected.map((s) => s.id))

  async function search() {
    if (!q.trim()) return
    setLoading(true)
    try { setHits(await api<CustomerHit[]>(`/api/pages/search?type=customers&q=${encodeURIComponent(q.trim())}`)) } finally { setLoading(false) }
  }
  const toggle = (c: CustomerHit) => onChange(ids.has(c.id) ? selected.filter((s) => s.id !== c.id) : [...selected, c])
  const visible = (hits ?? []).filter((h) => !exclude.includes(h.id))

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search() } }}
          placeholder="会員名・電話番号・会員ID" />
        <Button type="button" variant="outline" onClick={search} disabled={loading}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
        </Button>
      </div>
      {hits && (
        <div className="max-h-64 overflow-y-auto rounded-md border">
          {visible.length === 0 && <p className="p-3 text-sm text-muted-foreground">見つかりませんでした。新しい会員なら、会社の画面の「容器ナビから読み込む」を押してください。</p>}
          {visible.map((c) => (
            <label key={c.id} className="flex cursor-pointer items-start gap-2 border-b px-3 py-2 text-sm last:border-b-0 hover:bg-muted/50">
              <input type="checkbox" className="mt-1" checked={ids.has(c.id)} onChange={() => toggle(c)} />
              <span className="min-w-0 flex-1">
                <span className="font-medium">{c.comp_name || '（会社名なし）'}</span>
                {c.department && <span className="ml-1">{c.department}</span>}
                <span className="ml-2 text-xs text-muted-foreground">会員 {c.id}{c.pref ? `・${c.pref}` : ''}{c.tel ? `・${c.tel}` : ''}</span>
                {c.parent_name && <span className="block text-xs text-muted-foreground">親会員: {c.parent_name}</span>}
                {c.companies.length > 0 && <span className="block text-xs text-amber-700">ほかの専用ページのグループ: {c.companies.map((x) => x.name).join('、')}</span>}
              </span>
            </label>
          ))}
        </div>
      )}
      {selected.length > 0 && (
        <p className="text-xs text-muted-foreground">選んだ会員: {selected.map((s) => `${s.comp_name || '会員'}${s.department ? ' ' + s.department : ''}（${s.id}）`).join('、')}</p>
      )}
    </div>
  )
}
