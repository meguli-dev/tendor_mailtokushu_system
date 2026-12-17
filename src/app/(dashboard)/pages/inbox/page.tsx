'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NotifyRecipients } from '@/components/pages/notify-recipients'
import { RepSelect, repLabel } from '@/components/pages/sales-rep'
import { Spinner } from '@/components/pages/search-list'
import { api, fmtDate } from '@/components/common/utils'
import { toast } from 'sonner'
import type { inbox } from '@/lib/org/service'

type Data = Awaited<ReturnType<typeof inbox>>
type Login = Data['logins'][number]
type Hint = Data['hints'][number]

/** 新しい会員：割り当ての案を見て、OKを出す */
function LoginCard({ l, reps, onDone }: { l: Login; reps: string[]; onDone: () => void }) {
  // 'new' = 新しい企業 / 数字 = その企業に追加
  const [target, setTarget] = useState<'new' | number>(l.proposal.action === 'join' && l.proposal.org_id ? l.proposal.org_id : 'new')
  const [orgName, setOrgName] = useState(l.proposal.action === 'join' ? l.comp_name : l.proposal.org_name)
  const [stores, setStores] = useState(l.proposal.stores)
  const [busy, setBusy] = useState(false)
  const [rep, setRep] = useState<string | null>(l.proposal.sales_rep)
  const options = [
    ...(l.proposal.action === 'join' && l.proposal.org_id ? [{ org_id: l.proposal.org_id, name: l.proposal.org_name, reasons: l.proposal.reasons, rep: l.proposal.join_rep }] : []),
    ...l.candidates.filter((c) => c.org_id !== l.proposal.org_id),
  ]
  // 追加先の企業（か本部）の担当がもう決まっていれば、それに合わせる
  const decided = target === 'new' ? l.proposal.hq_rep : options.find((o) => o.org_id === target)?.rep ?? null
  const send = async (action: 'ok' | 'test' | 'hold') => {
    setBusy(true)
    try {
      const r = await api<{ message?: string }>('/api/pages/inbox', { method: 'POST', json: { type: 'login', customer_id: l.customer_id, action, org_id: target === 'new' ? null : target, org_name: target === 'new' ? orgName : null, hq_name: target === 'new' ? l.proposal.hq_name : null, stores, sales_rep: decided === null ? rep : null } })
      if (action === 'ok') toast.success(`登録しました${r.message ? `。${r.message}` : ''}`, { duration: 8000 })
      onDone()
    } catch { setBusy(false) }
  }
  return (
    <div className="space-y-3 border-b px-4 py-4 last:border-b-0">
      <div>
        <div className="font-medium">{[l.comp_name, l.department].filter(Boolean).join(' ') || `会員 ${l.customer_id}`}{l.status === 'hold' && <span className="ml-2 rounded-full border px-1.5 text-xs font-normal text-muted-foreground">保留中</span>}</div>
        <div className="text-xs text-muted-foreground">会員 {l.customer_id}{l.pref ? `・${l.pref}` : ''}{l.registered_at ? `・${fmtDate(l.registered_at)} 登録` : ''}{l.parent_name ? `・親会員 ${l.parent_name}` : ''}</div>
      </div>
      <div className="space-y-1.5 text-sm">
        <div className="text-xs font-medium text-muted-foreground">どの企業に入れますか</div>
        {options.map((o) => (
          <label key={o.org_id} className="flex cursor-pointer items-start gap-2">
            <input type="radio" className="mt-1" checked={target === o.org_id} onChange={() => setTarget(o.org_id)} />
            <span>「{o.name}」に追加<span className="ml-2 text-xs text-muted-foreground">{o.reasons.join('・')}</span></span>
          </label>
        ))}
        <label className="flex cursor-pointer items-center gap-2">
          <input type="radio" checked={target === 'new'} onChange={() => setTarget('new')} />
          <span className="shrink-0">新しい企業として登録</span>
          {target === 'new' && <Input value={orgName} onChange={(e) => setOrgName(e.target.value)} className="h-8 max-w-sm" />}
        </label>
      </div>
      <div className="space-y-1.5 text-sm">
        <div className="text-xs font-medium text-muted-foreground">店舗（{stores[0]?.destination_id ? '容器ナビの配送先' : '配送先がないので、会員そのものを店舗にします'}）</div>
        {stores.map((s, i) => (
          <Input key={s.destination_id ?? 'self'} value={s.name} onChange={(e) => setStores(stores.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className="h-8 max-w-sm" />
        ))}
      </div>
      <div className="space-y-1.5 text-sm">
        <div className="text-xs font-medium text-muted-foreground">営業担当（必ず選びます）</div>
        {decided !== null
          ? <p>{repLabel(decided)}<span className="ml-2 text-xs text-muted-foreground">{target === 'new' ? '本部' : 'この企業'}の担当に合わせます</span></p>
          : <div className="flex flex-wrap items-center gap-2"><RepSelect value={rep} reps={reps} onChange={setRep} />{rep === null ? <span className="text-xs text-amber-700">選ぶと登録できます。いないときは「該当なし」</span> : target !== 'new' && <span className="text-xs text-muted-foreground">「{options.find((o) => o.org_id === target)?.name}」全体の担当になります</span>}</div>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || (decided === null && rep === null)} onClick={() => send('ok')}>この内容で登録</Button>
        {l.status !== 'hold' && <Button size="sm" variant="outline" disabled={busy} onClick={() => send('hold')}>保留</Button>}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => send('test')}>テスト用なので外す</Button>
      </div>
    </div>
  )
}

function HintRow({ h, onDone }: { h: Hint; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const answer = async (a: 'different' | 'escalate' | 'agent' | 'not_agent') => {
    setBusy(true)
    try { await api('/api/pages/inbox', { method: 'POST', json: { type: 'hint', hint_id: h.id, answer: a } }); onDone() } catch { setBusy(false) }
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3 last:border-b-0">
      <div className="min-w-[260px] flex-1 text-sm">
        <div className="flex flex-wrap gap-x-2 gap-y-1">
          {h.orgs.map((o, i) => <span key={o.id}>{i > 0 && <span className="mr-2 text-muted-foreground">と</span>}<Link href={`/pages/orgs/${o.id}`} className="font-medium hover:underline">{o.name}</Link></span>)}
        </div>
        <div className="text-xs text-muted-foreground">{h.reasons.join('・')}</div>
      </div>
      {h.status === 'escalated' ? <span className="text-xs text-muted-foreground">平岡に連携済み（統合は手作業で対応します）</span>
        : h.kind === 'agent' ? (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => answer('agent')}>代行にする</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => answer('not_agent')}>代行ではない</Button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => answer('escalate')}>同じ企業（平岡に連携）</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => answer('different')}>別の企業</Button>
          </div>
        )}
    </div>
  )
}

export default function InboxPage() {
  const [d, setD] = useState<Data | null>(null)
  const [more, setMore] = useState(20)
  const load = useCallback(() => api<Data>('/api/pages/inbox').then(setD).catch(() => {}), [])
  useEffect(() => { load() }, [load])
  if (!d) return <Spinner />
  const okStore = async (store_id: number) => { await api('/api/pages/inbox', { method: 'POST', json: { type: 'store', store_id } }); load() }
  const same = d.hints.filter((h) => h.kind === 'same')
  const agent = d.hints.filter((h) => h.kind === 'agent')
  const nothing = !d.logins.length && !d.stores.length && !d.hints.length
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">確認待ち</h1>
        <p className="text-sm text-muted-foreground">容器ナビに新しく登録された会員は、ここで企業と店舗を確認してから登録します。</p>
      </div>
      {nothing && <p className="rounded-lg border bg-background p-6 text-center text-sm text-muted-foreground">確認待ちはありません。</p>}

      {d.logins.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">新しい会員 {d.logins.length}件</h2>
          <div className="rounded-lg border bg-background">{d.logins.map((l) => <LoginCard key={l.customer_id} l={l} reps={d.reps} onDone={load} />)}</div>
        </section>
      )}

      {d.stores.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">増えた配送先（店舗として追加） {d.stores.length}件</h2>
          <div className="rounded-lg border bg-background">
            {d.stores.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3 text-sm last:border-b-0">
                <div className="min-w-[220px] flex-1"><span className="font-medium">{s.name}</span><span className="ml-2 text-xs text-muted-foreground">{s.pref ?? ''}</span></div>
                <Link href={`/pages/orgs/${s.org_id}`} className="text-xs text-muted-foreground hover:underline">{s.org_name}</Link>
                <Button size="sm" variant="outline" onClick={() => okStore(s.id)}>店舗として追加</Button>
              </div>
            ))}
          </div>
        </section>
      )}

      <NotifyRecipients />

      {same.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">同じ企業かもしれない登録 {same.length}件</h2>
          <p className="text-xs text-muted-foreground">名前・電話番号・メールの企業ドメインが近いものです。上ほど確からしい順です。同じ企業のときは平岡に連携され、統合は手作業で行います。</p>
          <div className="rounded-lg border bg-background">{same.slice(0, more).map((h) => <HintRow key={h.id} h={h} onDone={load} />)}</div>
          {same.length > more && <Button variant="outline" size="sm" onClick={() => setMore(more + 50)}>もっと見る</Button>}
        </section>
      )}

      {agent.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">代行かもしれない企業 {agent.length}件</h2>
          <p className="text-xs text-muted-foreground">配送先に、ほかの企業の名前が入っている企業です。</p>
          <div className="rounded-lg border bg-background">{agent.map((h) => <HintRow key={h.id} h={h} onDone={load} />)}</div>
        </section>
      )}
    </div>
  )
}
