import { NextResponse } from 'next/server'
import { gptAuthorized, unauthorized } from '@/lib/gpt-api'
import { dpErrorResponse } from '@/lib/dp/api'
import { GPT_OPS, gptCtx, type GptOpName } from '@/lib/dp/gpt'

type Ctx = { params: Promise<{ op: string }> }
export const maxDuration = 120

export async function POST(request: Request, { params }: Ctx) {
  if (!gptAuthorized(request)) return unauthorized()
  const name = (await params).op as GptOpName
  const o = GPT_OPS[name]
  if (!o) return NextResponse.json({ error: `不明な操作: ${name}` }, { status: 404 })
  try {
    const input = o.input.parse(await request.json().catch(() => ({})))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return NextResponse.json(await (o.run as any)(input, await gptCtx()))
  } catch (e) {
    return dpErrorResponse(e)
  }
}
