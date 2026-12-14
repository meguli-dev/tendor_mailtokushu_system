// メールで届く6桁のコードでログインする（送信は Resend・info@meguli.jp から）
// ・コードは10分で切れる　・入力の間違いは5回まで　・送信は同じアドレスに10分で3通・1日10通、同じ接続元から10分で10通まで
// ・登録のないアドレスには、その場で「登録されていません」と返す（12/14 の指示。総当たりで登録の有無を探られないよう、回数制限は同じようにかける）
import { d1All, d1Batch } from '@/lib/d1/server-db'
import { userByEmail, type SessionUser } from './session'

const FROM = process.env.PORTAL_LOGIN_FROM || 'テンドール物流業務ポータル <info@meguli.jp>'
const TTL_MIN = 10
const MAX_ATTEMPTS = 5

export class LoginError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

const enc = new TextEncoder()
async function hashCode(email: string, code: string) {
  const secret = process.env.PORTAL_SESSION_SECRET
  if (!secret) throw new LoginError('ログインの設定（PORTAL_SESSION_SECRET）がまだです', 500)
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`login-code|${email}|${code}`)))
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('')
}
function newCode() {
  const buf = new Uint32Array(1)
  for (;;) {
    crypto.getRandomValues(buf)
    if (buf[0] < 4_294_000_000) return String(buf[0] % 1_000_000).padStart(6, '0')
  }
}
function same(a: string, b: string) {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}
const norm = (email: string) => email.trim().toLowerCase()

async function sendMail(to: string, code: string) {
  const key = process.env.RESEND_API_KEY
  if (!key) throw new LoginError('メール送信の設定（RESEND_API_KEY）がまだです', 500)
  const html = `<div style="font-family:sans-serif;font-size:15px;line-height:1.8;color:#222">
<p>テンドール物流業務ポータルのログイン用のコードです。</p>
<p style="font-size:30px;font-weight:bold;letter-spacing:6px;margin:16px 0">${code}</p>
<p>ログイン画面にこの6桁を入力してください。${TTL_MIN}分間有効です。</p>
<p style="color:#777;font-size:13px">心当たりがない場合は、このメールは破棄してください。コードを入力しないかぎり、ログインされることはありません。</p>
</div>`
  const text = `テンドール物流業務ポータルのログイン用のコードです。\n\n${code}\n\nログイン画面にこの6桁を入力してください。${TTL_MIN}分間有効です。\n心当たりがない場合は、このメールは破棄してください。`
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], subject: `【テンドール物流業務ポータル】ログイン用のコード ${code}`, html, text }),
  })
  if (!res.ok) {
    console.error('login code mail failed', res.status, (await res.text()).slice(0, 300))
    throw new LoginError('メールを送れませんでした。少し待ってからもう一度お試しください', 502)
  }
}

/** コードを作ってメールで送る。登録のないアドレスには送らず、登録がないと返す */
export async function requestCode(emailRaw: string, ip: string | null) {
  const email = norm(emailRaw)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw new LoginError('メールアドレスの形が正しくありません')
  const now = Date.now()
  const [c] = await d1All<{ m10: number; d1: number; ip10: number }>(
    `select
       (select count(*) from login_codes where email = ? and created_at > ?) as m10,
       (select count(*) from login_codes where email = ? and created_at > ?) as d1,
       (select count(*) from login_codes where ip = ? and created_at > ?) as ip10`,
    [email, now - 10 * 60e3, email, now - 864e5, ip ?? '-', now - 10 * 60e3],
  )
  if (c.m10 >= 3 || c.d1 >= 10 || c.ip10 >= 10) throw new LoginError('コードの送信が続いています。10分ほど待ってからもう一度お試しください', 429)

  const user = await userByEmail(email)
  const code = user ? newCode() : ''
  await d1Batch([
    { sql: 'delete from login_codes where created_at < ?', params: [now - 30 * 864e5] },
    { sql: 'update login_codes set used = 1 where email = ? and used = 0', params: [email] },
    { sql: 'insert into login_codes (email, code_hash, expires_at, ip, created_at) values (?, ?, ?, ?, ?)',
      params: [email, user ? await hashCode(email, code) : '', now + TTL_MIN * 60e3, ip ?? '-', now] },
  ])
  if (!user) throw new LoginError('このメールアドレスは登録されていません。入力に間違いがないか確かめてください。登録は管理者にご依頼ください', 404)
  await sendMail(user.email, code)
  return { ok: true }
}

/** コードを照合する。合っていれば、その人を返す */
export async function verifyCode(emailRaw: string, codeRaw: string): Promise<SessionUser> {
  const email = norm(emailRaw)
  const code = codeRaw.replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)).replace(/\D/g, '')
  const wrong = new LoginError('コードが違うか、期限が切れています。もう一度コードを送り直してください', 401)
  if (!email || code.length !== 6) throw new LoginError('メールに届いた6桁のコードを入力してください')
  const [row] = await d1All<{ id: number; code_hash: string; attempts: number }>(
    'select id, code_hash, attempts from login_codes where email = ? and used = 0 and expires_at > ? order by id desc limit 1', [email, Date.now()])
  if (!row || !row.code_hash) throw wrong
  if (row.attempts >= MAX_ATTEMPTS) throw new LoginError('入力の間違いが続いたため、このコードは使えなくなりました。コードを送り直してください', 401)
  if (!same(row.code_hash, await hashCode(email, code))) {
    await d1Batch([{ sql: 'update login_codes set attempts = attempts + 1 where id = ?', params: [row.id] }])
    throw row.attempts + 1 >= MAX_ATTEMPTS ? new LoginError('入力の間違いが続いたため、このコードは使えなくなりました。コードを送り直してください', 401) : new LoginError('コードが違います。メールに届いた6桁をもう一度確かめてください', 401)
  }
  await d1Batch([{ sql: 'update login_codes set used = 1 where id = ?', params: [row.id] }])
  const user = await userByEmail(email)
  if (!user) throw wrong
  return user
}
