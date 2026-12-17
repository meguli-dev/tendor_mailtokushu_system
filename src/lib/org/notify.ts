/** お知らせメール（Resend・noreply@cloud.pac-tendor.co.jp から）。通知先と、新しい会員のお知らせ。価格の変更のお知らせは dp/price-mail.ts */
import { d1All, d1Batch } from '@/lib/d1/server-db'
import { DpError, type DpCtx } from '@/lib/dp/errors'
import { resend } from '@/lib/mail/resend'
import { envLabel } from '@/lib/dp/scope'
import { takeUnnotified } from './service'

const FROM = process.env.PORTAL_NOTIFY_FROM || '業務ポータル <noreply@cloud.pac-tendor.co.jp>'
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
export const portalLink = (path: string, label: string) => {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '')
  return base ? `<p><a href="${base}${path}">${label}</a></p>` : ''
}
const inboxLink = () => portalLink('/pages/inbox', '確認待ちを開く')
/** 件名の頭。本番でない環境は、その名前も付ける */
export const subjectPrefix = () => `${envLabel() ? `【${envLabel()}】` : ''}【業務ポータル】`

/** お知らせの種類。new_member = 新しい会員 / price_change = 販売価格の変更 */
export type NotifyKind = 'new_member' | 'price_change'

/** 通知先：画面で追加した人（＋設定 PORTAL_NOTIFY_TO があればそれも） */
export async function listRecipients() {
  const rows = await d1All<{ email: string; created_at: string; new_member: number; price_change: number }>('SELECT email, created_at, new_member, price_change FROM dp_notify_recipients ORDER BY created_at')
  return { recipients: rows.map((r) => ({ ...r, new_member: !!r.new_member, price_change: !!r.price_change })), can_send: !!process.env.RESEND_API_KEY, from: FROM }
}
export async function recipientsOf(kind?: NotifyKind): Promise<string[]> {
  const env = (process.env.PORTAL_NOTIFY_TO ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  return [...new Set([...(await listRecipients()).recipients.filter((r) => !kind || r[kind]).map((r) => r.email), ...env])]
}

export async function addRecipient(ctx: DpCtx, email: string) {
  const e = email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new DpError('メールアドレスの形が正しくありません')
  await d1Batch([{ sql: 'INSERT INTO dp_notify_recipients (email, added_by) VALUES (?, ?) ON CONFLICT (email) DO NOTHING', params: [e, ctx.memberId] }])
  return listRecipients()
}
/** この人に、その種類のお知らせを送るかどうか */
export async function setRecipientKind(_ctx: DpCtx, email: string, kind: NotifyKind, on: boolean) {
  await d1Batch([{ sql: `UPDATE dp_notify_recipients SET ${kind === 'price_change' ? 'price_change' : 'new_member'} = ? WHERE email = ?`, params: [on ? 1 : 0, email.trim().toLowerCase()] }])
  return listRecipients()
}
export async function removeRecipient(_ctx: DpCtx, email: string) {
  await d1Batch([{ sql: 'DELETE FROM dp_notify_recipients WHERE email = ?', params: [email.trim().toLowerCase()] }])
  return listRecipients()
}

export async function send(to: string[], subject: string, html: string) {
  const { error } = await resend().emails.send({ from: FROM, to, subject, html })
  if (error) throw new DpError(`通知メールを送れませんでした: ${error.message}`, 502)
}

/** 通知先に、試しの1通を送る */
export async function sendTest() {
  const to = await recipientsOf()
  if (!to.length) throw new DpError('通知先がまだありません')
  if (!process.env.RESEND_API_KEY) throw new DpError('メール送信の設定（RESEND_API_KEY）がまだです')
  await send(to, `${subjectPrefix()}通知メールのテストです`, `<p>業務ポータルからの通知メールのテストです。容器ナビに新しい会員登録があったときと、販売価格が変わったときに、このアドレスにお知らせが届きます。</p>${inboxLink()}`)
  return { ok: true, sent: to.length }
}

/** 通知先が1人もいないあいだは送らない。送らなかった分は次回に回る */
export async function notifyNewLogins() {
  const to = await recipientsOf('new_member')
  if (!to.length || !process.env.RESEND_API_KEY) return { notified: 0, skipped: '通知先か送信の設定が未設定' }
  const rows = await takeUnnotified()
  if (!rows.length) return { notified: 0 }
  const list = rows.slice(0, 50).map((r) => `<li>${esc(r.comp_name || `会員 ${r.id}`)}（会員 ${r.id}${r.pref ? `・${esc(r.pref)}` : ''}）</li>`).join('')
  await send(to, `${subjectPrefix()}容器ナビに新しい会員が${rows.length}件あります`,
    `<p>容器ナビに新しい会員登録がありました。業務ポータルの「確認待ち」で、企業と店舗の割り当てを確認してください。</p><ul>${list}</ul>${rows.length > 50 ? `<p>ほか ${rows.length - 50}件</p>` : ''}${inboxLink()}`)
  return { notified: rows.length }
}
