import { idParam, withMember } from '@/lib/members/api'
import { deleteMember } from '@/lib/members/service'

/** メンバーの削除（管理者のみ） */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withMember(async (m) => deleteMember(idParam((await params).id), m), { admin: true })
}
