// Cloudflare 版：ブラウザから DB を直接使う経路は無くした（画面のデータは各 API ルートから取る）
import type { SupabaseClient } from '@supabase/supabase-js'

export function createClient(): SupabaseClient | null {
  return null
}
