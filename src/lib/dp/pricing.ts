/**
 * 値付けの決まり（Bカート・エビスマート共通。画面でもサーバーでも同じものを使う）
 *
 * - 持つのは「1個あたり・税抜」の単価（小数2桁まで）。
 * - パック価格（税抜）＝ 単価 × 入数。Bカートにはこの単価を、エビスマートには税込のパック価格を出す。
 * - 税込のパック価格に1円未満の端数が出ないこと。10% の商品は税抜のパック価格が10円単位、
 *   8%（軽減税率）の商品は50円単位なら、どちらのサイトでも同じ金額になり、丸め方の違いが出ない。
 */
export const TAX_RATE: Record<number, number> = { 1: 10, 2: 8 }   // Bカートの税区分ID → 税率(%)
export const taxRateOf = (taxTypeId: number | null | undefined) => TAX_RATE[taxTypeId ?? 1] ?? 10
/** 税抜のパック価格をこの単位にそろえる（円） */
export const packStep = (taxTypeId: number | null | undefined) => (taxRateOf(taxTypeId) === 8 ? 50 : 10)

const sen = (yen: number) => Math.round(yen * 100)   // 1/100円の整数にして計算する（小数の誤差を出さない）

export interface PriceCheck {
  pack_ex: number          // 税抜のパック価格
  pack_in: number          // 税込のパック価格（端数があるときは小数のまま）
  ok: boolean              // 決まりどおり（税込に端数が出ない）
  step: number
  /** 決まりに合う、いちばん近い単価の候補（安い側・高い側）。ok のときは空 */
  candidates: Array<{ unit_price: number; pack_ex: number; pack_in: number }>
}

export function checkPrice(unitPrice: number, quantity: number, taxTypeId?: number | null): PriceCheck {
  const q = Math.max(1, Math.round(quantity || 1))
  const rate = taxRateOf(taxTypeId)
  const step = packStep(taxTypeId)
  const packSen = sen(unitPrice) * q
  const inOf = (pSen: number) => (pSen * (100 + rate)) / 10000
  const ok = packSen % (step * 100) === 0
  const candidates: PriceCheck['candidates'] = []
  if (!ok) {
    const base = Math.floor(packSen / (step * 100))
    // 単価が小数2桁で表せるパック価格だけを候補にする（安い側・高い側で1つずつ）
    for (const dir of [-1, 1]) {
      for (let i = dir === -1 ? 0 : 1; Math.abs(i) <= 50; i += dir) {
        const pSen = (base + i) * step * 100
        if (pSen <= 0) break
        if (pSen % q === 0) { candidates.push({ unit_price: pSen / q / 100, pack_ex: pSen / 100, pack_in: inOf(pSen) }); break }
      }
    }
  }
  return { pack_ex: packSen / 100, pack_in: inOf(packSen), ok, step, candidates }
}

/** 決まりに合わない単価を入れようとしたときの文言（画面・API・Claude 共通） */
export function priceRuleMessage(unitPrice: number, quantity: number, taxTypeId?: number | null): string | null {
  const c = checkPrice(unitPrice, quantity, taxTypeId)
  if (c.ok) return null
  const cand = c.candidates.map((k) => `${k.unit_price}円（税込 ${k.pack_in.toLocaleString('ja-JP')}円）`).join(' か ')
  return `この料金だと税込が ${c.pack_in.toLocaleString('ja-JP')}円になり、1円未満の端数が出ます。税抜のパック価格（単価 × 入数）を${c.step}円単位にしてください${cand ? `。近い料金: ${cand}` : ''}`
}
