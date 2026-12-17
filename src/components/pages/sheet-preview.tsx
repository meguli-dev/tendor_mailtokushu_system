'use client'
/* eslint-disable @next/next/no-img-element -- Bカート（youki-navi.com）の画像をそのまま見せる */

import { useState } from 'react'
import { ImageOff } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { selectClass, storeLabel, yen } from '@/components/pages/shared'
import { FREIGHT_LABEL } from '@/lib/dp/constants'
import { imagesIn, imageUrl, noteIn, otherText } from '@/lib/dp/images'
import type { SheetDetail } from '@/lib/dp/service'

/** 専用ページのプレビュー：業務ポータルに入っている内容で、お客様にどう見えるかを出す（Bカートには何もしない） */
export function SheetPreview({ sheet, open, onOpenChange }: { sheet: SheetDetail; open: boolean; onOpenChange: (v: boolean) => void }) {
  const def = sheet.price_lists.find((p) => p.is_default)!
  const viewers = sheet.stores.filter((st) => sheet.visible_customer_ids.includes(st.customer_id))
  const [cid, setCid] = useState<number | null>(null)
  const viewer = viewers.find((v) => v.customer_id === cid) ?? viewers[0]
  const list = sheet.price_lists.find((p) => p.id === viewer?.price_list_id) ?? def
  const lines = sheet.lines.filter((l) => !l.removed_at)
  const priceOf = (l: SheetDetail['lines'][number]) => l.prices[String(list.id)] ?? l.prices[String(def.id)]
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>プレビュー</DialogTitle>
          <DialogDescription>いま業務ポータルに入っている内容で、お客様に見える商品・写真・料金です。容器ナビの実際の画面とは、並びや飾りが少し違います。</DialogDescription>
        </DialogHeader>
        {viewers.length > 1 && (
          <label className="flex items-center gap-2 text-sm">
            <span className="shrink-0 text-muted-foreground">この会員で見る</span>
            <select className={selectClass} value={viewer?.customer_id} onChange={(e) => setCid(Number(e.target.value))}>
              {viewers.map((v) => <option key={v.customer_id} value={v.customer_id}>{storeLabel(v)}（{v.customer_id}）</option>)}
            </select>
          </label>
        )}
        {viewers.length === 0 && <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">見せる会員が選ばれていません。このままでは誰にも見えません。</p>}
        {sheet.hidden && <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">このページは非表示です。お客様には見えません。</p>}
        <div className="rounded-lg border">
          <div className="border-b bg-muted/40 px-4 py-3 text-lg font-bold">{sheet.name}</div>
          {lines.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">商品がありません。</p>}
          {lines.map((l) => {
            const img = imagesIn(l.description)[0]
            const unit = priceOf(l)
            const note = [noteIn(l.description), otherText(l.description)].filter((x) => x && x !== '0')
            return (
              <div key={l.id} className="flex items-center gap-4 border-b px-4 py-3 last:border-b-0">
                <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded border bg-background">
                  {img ? <img src={imageUrl(img)} alt="" className="h-full w-full object-contain" loading="lazy" /> : <ImageOff className="h-6 w-6 text-muted-foreground/50" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{l.name}</div>
                  <div className="text-xs text-muted-foreground">入数 {l.quantity.toLocaleString()}{l.unit ?? ''}・{FREIGHT_LABEL[l.freight]}</div>
                  {note.map((x, i) => <div key={i} className="mt-1 text-sm">{x}</div>)}
                </div>
                <div className="shrink-0 text-right">
                  {unit == null ? <span className="text-sm text-destructive">料金が未入力</span> : (
                    <>
                      <div className="text-lg font-bold">{yen(Math.round(unit * l.quantity))}</div>
                      <div className="text-xs text-muted-foreground">単価 {yen(unit)} × {l.quantity.toLocaleString()}（税抜）</div>
                    </>
                  )}
                </div>
              </div>
            )
          })}
        </div>
        {viewer && <p className="text-xs text-muted-foreground">価格グループ：{list.name}</p>}
      </DialogContent>
    </Dialog>
  )
}
