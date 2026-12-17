import { NextResponse } from 'next/server'
import { cronAuthorized } from '@/lib/cron'
import { notifyPriceChanges } from '@/lib/dp/price-mail'
import { syncCatalog } from '@/lib/dp/sync'

export const maxDuration = 800

/** 毎朝：Bカートの商品セットを読み直し、管理画面で直接変えられた価格を履歴に残して、メールで知らせる */
export async function GET(request: Request) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const synced = await syncCatalog()
    return NextResponse.json({ ...synced, mail: await notifyPriceChanges() })
  } catch (e) {
    console.error('[cron catalog]', e)
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
