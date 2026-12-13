/** 新しい会員が確認待ちに入ったことをメールで知らせる（Resend・info@meguli.jp から） */
import { resend } from '@/lib/mail/resend'
import { takeUnnotified } from './service'

const FROM = process.env.PORTAL_NOTIFY_FROM || '業務ポータル <info@meguli.jp>'
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** 受け取る人（PORTAL_NOTIFY_TO・カンマ区切り）が未設定のあいだは送らない。送らなかった分は次回に回る */
export async function notifyNewLogins() {
  const to = (process.env.PORTAL_NOTIFY_TO ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  if (!to.length || !process.env.RESEND_API_KEY) return { notified: 0, skipped: '通知先が未設定' }
  const rows = await takeUnnotified()
  if (!rows.length) return { notified: 0 }
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '')
  const list = rows.slice(0, 50).map((r) => `<li>${esc(r.comp_name || `会員 ${r.id}`)}（会員 ${r.id}${r.pref ? `・${esc(r.pref)}` : ''}）</li>`).join('')
  const { error } = await resend().emails.send({
    from: FROM, to,
    subject: `【業務ポータル】容器ナビに新しい会員が${rows.length}件あります`,
    html: `<p>容器ナビに新しい会員登録がありました。業務ポータルの「確認待ち」で、会社と店舗の割り当てを確認してください。</p><ul>${list}</ul>${rows.length > 50 ? `<p>ほか ${rows.length - 50}件</p>` : ''}${base ? `<p><a href="${base}/pages/inbox">確認待ちを開く</a></p>` : ''}`,
  })
  if (error) throw new Error(`通知メールを送れませんでした: ${error.message}`)
  return { notified: rows.length }
}
