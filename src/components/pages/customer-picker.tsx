'use client'

import { useEffect, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { CustomerHit } from '@/lib/dp/service'
import { api } from './shared'

/**
 * 容器ナビの会員を選ぶ。
 * sameAs（すでに入っている会員）があるときは、同じ会社の会員だけを並べる。ほかの会社の会員は、チェックを入れたときだけ探せる
 */
export function CustomerPicker({ selected, onChange, exclude = [], sameAs = [] }: {
  selected: CustomerHit[]
  onChange: (v: CustomerHit[]) => void
  exclude?: number[]
  sameAs?: number[]
}) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<CustomerHit[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [others, setOthers] = useState(false)
  const [same, setSame] = useState<CustomerHit[] | null>(null)
  const ids = new Set(selected.map((s) => s.id))
  const scoped = sameAs.length > 0 && !others
  const sameKey = sameAs.join(',')
  useEffect(() => {
    if (!sameKey) return
    let alive = true
    api<CustomerHit[]>(`/api/pages/search?type=customers&same_as=${sameKey}`, { silent: true }).then((r) => { if (alive) setSame(r) }).catch(() => { if (alive) setSame([]) })
    return () => { alive = false }
  }, [sameKey])

  async function search() {
    if (!q.trim()) return
    setLoading(true)
    try { setHits(await api<CustomerHit[]>(`/api/pages/search?type=customers&q=${encodeURIComponent(q.trim())}`)) } finally { setLoading(false) }
  }
  const toggle = (c: CustomerHit) => onChange(ids.has(c.id) ? selected.filter((s) => s.id !== c.id) : [...selected, c])
  const word = q.trim().normalize('NFKC').toLowerCase()
  const visible = scoped
    ? (same ?? []).filter((h) => !exclude.includes(h.id) && (!word || `${h.comp_name} ${h.department ?? ''} ${h.id} ${h.pref ?? ''}`.normalize('NFKC').toLowerCase().includes(word)))
    : (hits ?? []).filter((h) => !exclude.includes(h.id))
  const showList = scoped ? same !== null : hits !== null

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (!scoped) search() } }}
          placeholder={scoped ? '同じ会社の会員を絞り込む' : '会員名・電話番号・会員ID'} />
        {!scoped && (
          <Button type="button" variant="outline" onClick={search} disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          </Button>
        )}
      </div>
      {scoped && same === null && <p className="p-3 text-sm text-muted-foreground">読み込み中…</p>}
      {showList && (
        <div className="max-h-64 overflow-y-auto rounded-md border">
          {visible.length === 0 && <p className="p-3 text-sm text-muted-foreground">{scoped ? '同じ会社の会員で、追加できるものはありません。' : '見つかりませんでした。新しい会員なら、会社の画面の「容器ナビから読み込む」を押してください。'}</p>}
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
      {sameAs.length > 0 && (
        <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={others} onChange={(e) => { setOthers(e.target.checked); setQ('') }} />
          ほかの会社の会員も探す（本部と加盟店で会社が分かれているときなど）
        </label>
      )}
      {selected.length > 0 && (
        <p className="text-xs text-muted-foreground">選んだ会員: {selected.map((s) => `${s.comp_name || '会員'}${s.department ? ' ' + s.department : ''}（${s.id}）`).join('、')}</p>
      )}
    </div>
  )
}
