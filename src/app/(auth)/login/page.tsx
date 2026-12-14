'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

async function post(url: string, body: unknown) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const data = (await res.json().catch(() => ({}))) as { error?: string; sales?: boolean }
    return res.ok ? { ok: true as const, data } : { ok: false as const, error: data.error || 'うまくいきませんでした。もう一度お試しください' }
  } catch {
    return { ok: false as const, error: '通信できませんでした。接続を確かめて、もう一度お試しください' }
  }
}

export default function LoginPage() {
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault()
    setLoading(true); setError(''); setNote('')
    const r = await post('/api/auth/code', { email })
    setLoading(false)
    if (!r.ok) return setError(r.error)
    if (step === 'code') setNote('コードを送り直しました。新しく届いたメールのコードを入力してください。')
    setCode(''); setStep('code')
  }

  async function login(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true); setError(''); setNote('')
    const r = await post('/api/auth/login', { email, code })
    if (!r.ok) { setLoading(false); return setError(r.error) }
    window.location.href = r.data.sales ? '/members' : '/'
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/50 px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">テンドール物流業務ポータル</CardTitle>
          <CardDescription className="text-base">ログイン</CardDescription>
        </CardHeader>
        <CardContent>
          {step === 'email' ? (
            <form onSubmit={sendCode} className="space-y-4">
              <p className="text-sm text-muted-foreground">
                登録しているメールアドレスを入力してください。ログイン用の6桁のコードをメールでお送りします。
              </p>
              <div className="space-y-2">
                <Label htmlFor="email">メールアドレス</Label>
                <Input id="email" type="email" autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} required />
              </div>
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? '送信中…' : 'コードをメールで送る'}
              </Button>
            </form>
          ) : (
            <form onSubmit={login} className="space-y-4">
              <p className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground">{email}</span> に6桁のコードをお送りしました。info@meguli.jp から届くメールを確認して、コードを入力してください（10分間有効）。
              </p>
              <div className="space-y-2">
                <Label htmlFor="code">6桁のコード</Label>
                <Input
                  id="code" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={8}
                  className="text-center text-2xl tracking-[0.4em] h-12"
                  value={code} onChange={(e) => setCode(e.target.value)} required
                />
              </div>
              {note && <p className="text-sm text-muted-foreground">{note}</p>}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? '確認中…' : 'ログイン'}
              </Button>
              <p className="text-xs text-muted-foreground">
                メールが届かないときは、迷惑メールフォルダを確認してください。利用者として登録されていないメールアドレスには届きません。登録は管理者にご依頼ください。
              </p>
              <div className="flex justify-between text-sm">
                <button type="button" className="underline underline-offset-2 disabled:opacity-50" disabled={loading} onClick={() => sendCode()}>
                  コードを送り直す
                </button>
                <button type="button" className="underline underline-offset-2" onClick={() => { setStep('email'); setCode(''); setError(''); setNote('') }}>
                  メールアドレスを入れ直す
                </button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
