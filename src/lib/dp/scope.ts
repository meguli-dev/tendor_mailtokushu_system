/**
 * ステージング用：Bカートから取り込む会員をしぼる。
 * DP_SYNC_CUSTOMER_IDS（カンマ区切りの会員ID）があるときは、その会員と、その会員だけに見える商品しか取り込まない。
 * 実際のお客様の情報をステージングに持ち込まないためのもの。本番では設定しない（＝全部取り込む）。
 */
export function syncScope(): Set<number> | null {
  const ids = (process.env.DP_SYNC_CUSTOMER_IDS ?? '').split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0)
  return ids.length ? new Set(ids) : null
}

/** 商品の「見せる会員」（カンマ区切り）が、取り込む範囲に入っているか。見せる会員の指定がない商品（通常商品）はいつも入る */
export function productInScope(visibleCustomerId: string | null | undefined, scope: Set<number> | null): boolean {
  if (!scope) return true
  const ids = String(visibleCustomerId ?? '').split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0)
  return ids.length === 0 || ids.some((id) => scope.has(id))
}

/** 画面に出す環境の名前（例「ステージング」）。本番では設定しない */
export const envLabel = () => (process.env.PORTAL_ENV_LABEL ?? '').trim()
