import { NextResponse } from 'next/server'
import { cronAuthorized } from '@/lib/cron'
import { priceHistoryStartedAt } from '@/lib/dp/price-history'
import { notifyPriceChanges } from '@/lib/dp/price-mail'
import { runReservations } from '@/lib/dp/reserve'
import { syncCatalog } from '@/lib/dp/sync'

export const maxDuration = 800

/**
 * 1時間ごと：時間になった価格の予約を入れ、価格が変わっていれば事務にメールで知らせる。
 * remaining が残っているあいだは、worker.ts がもう一度呼ぶ（1回で100件まで）。
 * 価格の履歴をまだ始めていないときは、最初の1回だけ商品を全部読んで、いまの価格を残す
 */
export async function GET(request: Request) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const r = await runReservations()
    if (r.remaining > 0) return NextResponse.json(r)
    const started = (await priceHistoryStartedAt()) ? {} : { first_read: await syncCatalog() }
    return NextResponse.json({ ...r, ...started, mail: await notifyPriceChanges() })
  } catch (e) {
    console.error('[cron hourly]', e)
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
