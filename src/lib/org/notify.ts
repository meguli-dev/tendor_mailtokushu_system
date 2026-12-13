/** 新しい会員が確認待ちに入ったことをメールで知らせる（Resend・info@meguli.jp から） */
import { d1All, d1Batch } from '@/lib/d1/server-db'
import { DpError, type DpCtx } from '@/lib/dp/errors'
import { resend } from '@/lib/mail/resend'
import { takeUnnotified } from './service'

const FROM = process.env.PORTAL_NOTIFY_FROM || '業務ポータル <info@meguli.jp>'
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const inboxLink = () => {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '')
  return base ? `<p><a href="${base}/pages/inbox">確認待ちを開く</a></p>` : ''
}

/** 通知先：画面で追加した人（＋設定 PORTAL_NOTIFY_TO があればそれも） */
export async function listRecipients() {
  const rows = await d1All<{ email: string; created_at: string }>('SELECT email, created_at FROM dp_notify_recipients ORDER BY created_at')
  return { recipients: rows, can_send: !!process.env.RESEND_API_KEY, from: FROM }
}
async function recipients(): Promise<string[]> {
  const env = (process.env.PORTAL_NOTIFY_TO ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  return [...new Set([...(await listRecipients()).recipients.map((r) => r.email), ...env])]
}

export async function addRecipient(ctx: DpCtx, email: string) {
  const e = email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new DpError('メールアドレスの形が正しくありません')
  await d1Batch([{ sql: 'INSERT INTO dp_notify_recipients (email, added_by) VALUES (?, ?) ON CONFLICT (email) DO NOTHING', params: [e, ctx.memberId] }])
  return listRecipients()
}
export async function removeRecipient(_ctx: DpCtx, email: string) {
  await d1Batch([{ sql: 'DELETE FROM dp_notify_recipients WHERE email = ?', params: [email.trim().toLowerCase()] }])
  return listRecipients()
}

async function send(to: string[], subject: string, html: string) {
  const { error } = await resend().emails.send({ from: FROM, to, subject, html })
  if (error) throw new DpError(`通知メールを送れませんでした: ${error.message}`, 502)
}

/** 通知先に、試しの1通を送る */
export async function sendTest() {
  const to = await recipients()
  if (!to.length) throw new DpError('通知先がまだありません')
  if (!process.env.RESEND_API_KEY) throw new DpError('メール送信の設定（RESEND_API_KEY）がまだです')
  await send(to, '【業務ポータル】通知メールのテストです', `<p>業務ポータルからの通知メールのテストです。容器ナビに新しい会員登録があると、このアドレスにお知らせが届きます。</p>${inboxLink()}`)
  return { ok: true, sent: to.length }
}

/** 通知先が1人もいないあいだは送らない。送らなかった分は次回に回る */
export async function notifyNewLogins() {
  const to = await recipients()
  if (!to.length || !process.env.RESEND_API_KEY) return { notified: 0, skipped: '通知先か送信の設定が未設定' }
  const rows = await takeUnnotified()
  if (!rows.length) return { notified: 0 }
  const list = rows.slice(0, 50).map((r) => `<li>${esc(r.comp_name || `会員 ${r.id}`)}（会員 ${r.id}${r.pref ? `・${esc(r.pref)}` : ''}）</li>`).join('')
  await send(to, `【業務ポータル】容器ナビに新しい会員が${rows.length}件あります`,
    `<p>容器ナビに新しい会員登録がありました。業務ポータルの「確認待ち」で、会社と店舗の割り当てを確認してください。</p><ul>${list}</ul>${rows.length > 50 ? `<p>ほか ${rows.length - 50}件</p>` : ''}${inboxLink()}`)
  return { notified: rows.length }
}
