// Cloudflare 版：service role の代わり（D1 を直接）。auth.admin は users 表で置き換える
import { createD1Client, d1All } from '@/lib/d1/server-db'
import { userById } from '@/lib/auth/session'

const adminAuth = {
  async getUser() {
    return { data: { user: null }, error: { message: 'service client' } }
  },
  admin: {
    async getUserById(id: string) {
      const user = await userById(id)
      return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: 'User not found', status: 404 } }
    },
    async updateUserById(id: string, attrs: { app_metadata?: Record<string, unknown>; user_metadata?: Record<string, unknown> }) {
      if (attrs.app_metadata) await d1All('update users set raw_app_meta_data = ?, updated_at = ? where id = ?', [JSON.stringify(attrs.app_metadata), new Date().toISOString(), id])
      if (attrs.user_metadata) await d1All('update users set raw_user_meta_data = ?, updated_at = ? where id = ?', [JSON.stringify(attrs.user_metadata), new Date().toISOString(), id])
      const user = await userById(id)
      return { data: { user }, error: null }
    },
  },
}

export function createAdminClient() {
  return createD1Client(adminAuth)
}
