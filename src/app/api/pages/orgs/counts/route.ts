import { withDp } from '@/lib/dp/api'
import { counts } from '@/lib/org/service'

export async function GET() {
  return withDp(() => counts())
}
