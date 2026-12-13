import { NextResponse } from 'next/server'
import { cronAuthorized } from '@/lib/cron'
import { notifyNewLogins } from '@/lib/org/notify'
import { syncAndIntake } from '@/lib/org/service'

export const maxDuration = 800

/** 毎朝：Bカートの会員・配送先を読み、新しい会員を確認待ちに入れて、メールで知らせる */
export async function GET(request: Request) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const synced = await syncAndIntake()
    const mail = synced.initial_needed ? { notified: 0 } : await notifyNewLogins()
    return NextResponse.json({ ...synced, ...mail })
  } catch (e) {
    console.error('[cron org-sync]', e)
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
