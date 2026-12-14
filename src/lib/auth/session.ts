// Cloudflare 版のログイン（Supabase Auth の置き換え）
// 1) Cloudflare Access を前に置いたとき：Cf-Access-Jwt-Assertion を検証してメールを取る（CF_ACCESS_TEAM_DOMAIN・CF_ACCESS_AUD があるとき）
// 2) Access を付けるまでの間：ログイン画面でメール＋合言葉（PORTAL_LOGIN_PASSCODE）→ 署名付き Cookie（PORTAL_SESSION_SECRET）
// どちらも、D1 の users（Supabase の auth.users を写したもの）に登録のあるメールだけ通す。id・app_metadata は Supabase の時と同じ値
import { d1All } from '@/lib/d1/server-db'

export const SESSION_COOKIE = 'portal_session'
const SESSION_DAYS = 30

export type SessionUser = {
  id: string
  email: string
  aud: string
  role: string
  app_metadata: Record<string, unknown>
  user_metadata: Record<string, unknown>
  created_at: string
}

type UserRow = { id: string; email: string; raw_app_meta_data: string | null; raw_user_meta_data: string | null; created_at: string | null }

const parse = (s: string | null) => {
  try { return s ? (JSON.parse(s) as Record<string, unknown>) : {} } catch { return {} }
}

export function toSessionUser(r: UserRow): SessionUser {
  return {
    id: r.id, email: r.email, aud: 'authenticated', role: 'authenticated',
    app_metadata: parse(r.raw_app_meta_data), user_metadata: parse(r.raw_user_meta_data),
    created_at: r.created_at ?? '2026-01-01T00:00:00.000Z',
  }
}

// メンバー管理で「無効」にした人は通さない（メンバー管理に載っていない人は、これまでどおり通す）
const NOT_DISABLED = `not exists (select 1 from sfa_members m where m.active = 0 and (m.auth_user_id = users.id or lower(m.email) = lower(users.email)))`

export async function userByEmail(email: string): Promise<SessionUser | null> {
  const e = email.trim().toLowerCase()
  if (!e) return null
  const rows = await d1All<UserRow>(`select id, email, raw_app_meta_data, raw_user_meta_data, created_at from users where lower(email) = ? and ${NOT_DISABLED} limit 1`, [e])
  return rows[0] ? toSessionUser(rows[0]) : null
}

export async function userById(id: string): Promise<SessionUser | null> {
  const rows = await d1All<UserRow>(`select id, email, raw_app_meta_data, raw_user_meta_data, created_at from users where id = ? and ${NOT_DISABLED} limit 1`, [id])
  return rows[0] ? toSessionUser(rows[0]) : null
}

const enc = new TextEncoder()
function b64url(buf: ArrayBuffer | Uint8Array) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function b64urlDecode(s: string) {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
async function hmac(secret: string, data: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(data)))
}
function timingSafeEqualStr(a: string, b: string) {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

export async function signSession(email: string) {
  const secret = process.env.PORTAL_SESSION_SECRET
  if (!secret) throw new Error('PORTAL_SESSION_SECRET が未設定')
  const exp = Date.now() + SESSION_DAYS * 864e5
  const body = `${email.trim().toLowerCase()}|${exp}`
  return { value: `${b64url(enc.encode(body))}.${await hmac(secret, body)}`, expires: new Date(exp) }
}

export async function verifySession(cookie: string | undefined | null): Promise<SessionUser | null> {
  const secret = process.env.PORTAL_SESSION_SECRET
  if (!cookie || !secret) return null
  const [p, sig] = cookie.split('.')
  if (!p || !sig) return null
  let body: string
  try { body = new TextDecoder().decode(b64urlDecode(p)) } catch { return null }
  if (!timingSafeEqualStr(sig, await hmac(secret, body))) return null
  const [email, exp] = body.split('|')
  if (!email || Number(exp) < Date.now()) return null
  return userByEmail(email)
}

// 合言葉ログインは Cloudflare Access を付けるまでのつなぎ。共通の合言葉なので、使えるメールを PORTAL_PASSCODE_EMAILS（カンマ区切り）に絞る。
// Access を付けたら PORTAL_LOGIN_PASSCODE を消して、この経路を閉じる
export function checkPasscode(email: string, passcode: string) {
  const want = process.env.PORTAL_LOGIN_PASSCODE
  const allowed = (process.env.PORTAL_PASSCODE_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  if (!want || !allowed.includes(email.trim().toLowerCase())) return false
  return timingSafeEqualStr(passcode, want)
}

// ---- Cloudflare Access ----
type Jwk = JsonWebKey & { kid: string }
let certCache: { at: number; keys: Jwk[] } | null = null
async function accessKeys(team: string) {
  if (certCache && Date.now() - certCache.at < 3600e3) return certCache.keys
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`)
  const j = (await res.json()) as { keys: Jwk[] }
  certCache = { at: Date.now(), keys: j.keys }
  return j.keys
}

/** Cloudflare Access が本人確認したメールアドレス。署名・宛先・期限が正しいときだけ返す（登録の有無は見ない） */
export async function accessEmail(token: string | null | undefined): Promise<string | null> {
  const team = process.env.CF_ACCESS_TEAM_DOMAIN
  const aud = process.env.CF_ACCESS_AUD
  if (!token || !team || !aud) return null
  try {
    const [h, p, s] = token.split('.')
    const header = JSON.parse(new TextDecoder().decode(b64urlDecode(h)))
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(p)))
    const jwk = (await accessKeys(team)).find((k) => k.kid === header.kid)
    if (!jwk) return null
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlDecode(s), enc.encode(`${h}.${p}`))
    if (!ok) return null
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud]
    if (!auds.includes(aud)) return null
    if (payload.exp * 1000 < Date.now()) return null
    if (payload.iss !== `https://${team}`) return null
    const email = String(payload.email ?? '').trim().toLowerCase()
    return email || null
  } catch {
    return null
  }
}

export async function verifyAccessJwt(token: string | null | undefined): Promise<SessionUser | null> {
  const email = await accessEmail(token)
  return email ? userByEmail(email) : null
}

/** リクエストのヘッダーと Cookie から、ログイン中の人を返す */
export async function userFromRequest(getHeader: (n: string) => string | null | undefined, getCookie: (n: string) => string | undefined) {
  return (await verifyAccessJwt(getHeader('cf-access-jwt-assertion'))) ?? (await verifySession(getCookie(SESSION_COOKIE)))
}
