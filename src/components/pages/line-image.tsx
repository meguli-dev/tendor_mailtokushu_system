'use client'

/* eslint-disable @next/next/no-img-element -- Bカート（youki-navi.com）の画像をそのまま見せる */
import { useEffect, useState } from 'react'
import { ImageIcon, ImageOff, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api } from '@/components/pages/shared'
import { hasOldDomain, imagesIn, imageUrl } from '@/lib/dp/images'
import type { ImageCandidate } from '@/lib/dp/image-candidates'
import { cn } from '@/lib/utils'

/** 行の左に出す小さな画像。押すと画像を選ぶ画面を開く */
export function LineImageButton({ description, onClick }: { description: string | null; onClick: () => void }) {
  const src = imagesIn(description)[0]
  const broken = hasOldDomain(description)
  return (
    <button type="button" onClick={onClick} title={broken ? '旧ドメインの画像のため、Bカートで表示されていません' : src ? '画像を変える' : '画像を付ける'}
      className={cn('flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded border bg-muted/30 hover:border-primary', broken && 'border-2 border-destructive')}>
      {src ? <img src={imageUrl(src)} alt="" className="h-full w-full object-contain" loading="lazy" />
        : <ImageIcon className="h-4 w-4 text-muted-foreground" />}
    </button>
  )
}

/** 画像を選ぶ。同じ商品の、他の専用ページで使っている画像と通常品の写真を候補に出す */
export function LineImageDialog({ line, onOpenChange, onPick, onDescription }: {
  line: { id: number; name: string; description: string | null } | null
  onOpenChange: (v: boolean) => void
  onPick: (path: string | null) => Promise<void>
  onDescription: (html: string) => Promise<void>
}) {
  const [cands, setCands] = useState<ImageCandidate[] | null>(null)
  const [path, setPath] = useState('')
  const [html, setHtml] = useState('')
  const [saving, setSaving] = useState(false)
  const current = imagesIn(line?.description)[0] ?? null

  useEffect(() => {
    if (!line) return
    let alive = true
    setCands(null); setPath(''); setHtml(line.description ?? '')
    api<ImageCandidate[]>(`/api/pages/images?line_id=${line.id}`).then((c) => { if (alive) setCands(c) }).catch(() => { if (alive) setCands([]) })
    return () => { alive = false }
  }, [line])

  async function run(fn: () => Promise<void>) {
    setSaving(true)
    try { await fn(); onOpenChange(false) } finally { setSaving(false) }
  }

  return (
    <Dialog open={!!line} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>商品の画像</DialogTitle>
          <DialogDescription>{line?.name}。同じ商品の画像を、他の専用ページと通常品から探しました。選ぶと、反映のときにBカートのセットの説明欄に入ります。</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-md bg-muted/40 p-2 text-sm">
            <span className="text-muted-foreground">今の画像</span>
            {current
              ? <><img src={imageUrl(current)} alt="" className="h-16 w-16 rounded border bg-background object-contain" /><span className="truncate text-xs text-muted-foreground">{current}</span></>
              : <span>なし</span>}
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-medium">候補</h3>
            {cands === null && <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
            {cands?.length === 0 && <p className="text-sm text-muted-foreground">同じ商品の画像が見つかりませんでした。下にパスを入れてください。</p>}
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {cands?.map((c) => (
                <button key={c.path} type="button" disabled={saving} onClick={() => run(() => onPick(c.path))} title={c.path}
                  className={cn('space-y-1 rounded-md border p-1.5 text-left hover:border-primary', c.path === current && 'border-primary ring-1 ring-primary')}>
                  <img src={c.url} alt="" className="aspect-square w-full rounded bg-background object-contain" loading="lazy" />
                  <div className="text-[11px] leading-tight text-muted-foreground">
                    {c.source === 'page' ? `専用ページ ${c.uses}件で使用` : '通常品の写真'}
                    <div className="truncate">{c.label}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <h3 className="text-sm font-medium">パスを直接入れる</h3>
            <div className="flex gap-2">
              <Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="/uploads/images/…/xxx.jpg（Bカートにある画像）" />
              <Button variant="outline" disabled={saving || !path.trim().startsWith('/')} onClick={() => run(() => onPick(path.trim()))}>使う</Button>
            </div>
            {path.trim().startsWith('/') && <img src={imageUrl(path.trim())} alt="" className="h-20 w-20 rounded border object-contain" />}
          </div>

          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">説明欄（HTML）を直接直す</summary>
            <p className="mt-1 text-xs text-muted-foreground">注意書き（1行）は、商品の一覧にある「注意書き」の欄で直せます。前から書いてある文章は、ここで直します。</p>
            <textarea className="mt-2 h-40 w-full rounded-md border bg-transparent p-2 font-mono text-xs" value={html} onChange={(e) => setHtml(e.target.value)} />
            <Button size="sm" variant="outline" disabled={saving || html === (line?.description ?? '')} onClick={() => run(() => onDescription(html))}>説明欄を保存</Button>
          </details>
        </div>

        <DialogFooter className="gap-2">
          {current && <Button variant="ghost" className="mr-auto text-muted-foreground" disabled={saving} onClick={() => run(() => onPick(null))}><ImageOff className="h-4 w-4" />画像を外す</Button>}
          <Button variant="outline" onClick={() => onOpenChange(false)}>閉じる</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
