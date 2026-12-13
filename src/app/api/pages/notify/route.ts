import { z } from 'zod'
import { body, withDp } from '@/lib/dp/api'
import { addRecipient, listRecipients, removeRecipient, sendTest } from '@/lib/org/notify'

/** 通知メールを受け取る人 */
export async function GET() {
  return withDp(() => listRecipients())
}

const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), email: z.string() }),
  z.object({ action: z.literal('remove'), email: z.string() }),
  z.object({ action: z.literal('test') }),
])

export async function POST(request: Request) {
  return withDp(async (ctx) => {
    const v = await body(request, input)
    if (v.action === 'add') return addRecipient(ctx, v.email)
    if (v.action === 'remove') return removeRecipient(ctx, v.email)
    return sendTest()
  }, { admin: true })
}
