import { NextResponse } from 'next/server'
import { gptOpenApi } from '@/lib/dp/gpt'

/** GPTs Actions 用 OpenAPI（専用ページ登録）。スキーマ自体に機密なし */
export async function GET() {
  return NextResponse.json(gptOpenApi(process.env.NEXT_PUBLIC_APP_URL || 'https://tendor-mailtokushu-system.vercel.app'))
}
