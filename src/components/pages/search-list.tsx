'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/components/pages/shared'

/** 検索欄＋一覧の共通部品。初めは q なしで読み込む */
export function useSearchList<T>(url: string) {
  const [q, setQ] = useState('')
  const [data, setData] = useState<T | null>(null)
  const load = useCallback(async (query = '') => {
    setData(null)
    setData(await api<T>(`${url}${query ? `?q=${encodeURIComponent(query)}` : ''}`).catch(() => null))
  }, [url])
  useEffect(() => {
    let alive = true
    api<T>(url).then((r) => { if (alive) setData(r) }).catch(() => {})
    return () => { alive = false }
  }, [url])
  return { q, setQ, data, load }
}

export function SearchBox({ q, setQ, onSearch, placeholder }: { q: string; setQ: (v: string) => void; onSearch: (q: string) => void; placeholder: string }) {
  return (
    <div className="flex gap-2 rounded-lg border bg-background p-3">
      <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onSearch(q.trim())} placeholder={placeholder} />
      <Button variant="outline" onClick={() => onSearch(q.trim())}><Search className="h-4 w-4" /></Button>
    </div>
  )
}

export const Spinner = () => <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
