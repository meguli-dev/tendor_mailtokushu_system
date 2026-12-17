import { withDp } from '@/lib/dp/api'
import { bulkRows } from '@/lib/dp/reserve'
import { BULK_HEADER, toCsv } from '@/lib/dp/reserve-types'

/** まとめて予約するための表（CSV）。「新しい単価」に入れて、画面に戻してもらう */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams
  const k = sp.get('kind')
  return withDp(async () => {
    const rows = await bulkRows({ kind: k === 'regular' || k === 'cost' ? k : 'page', q: sp.get('q') ?? '' })
    return new Response(toCsv([BULK_HEADER, ...rows.map((r) => [r.id, r.kind, r.place, r.name, r.quantity, r.group_name, r.price, ''])]), {
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="prices.csv"', 'X-Rows': String(rows.length), 'Cache-Control': 'no-store' },
    })
  }, { admin: true })
}
