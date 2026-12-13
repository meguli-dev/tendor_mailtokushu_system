/** メンバーの入力スキーマ */
import { z } from 'zod'

const optText = z.string().trim().max(5000).nullish()

export const memberSchema = z.object({
  id: z.number().int().optional(),
  name: z.string().trim().min(1).max(50),
  tenant_id: z.string().uuid(),
  role: z.enum(['admin', 'sales']),
  email: z.string().trim().email().nullish().or(z.literal('').transform(() => null)),
  chatwork_account_id: optText,
  chatwork_room_id: optText,
  active: z.boolean().optional(),
})
