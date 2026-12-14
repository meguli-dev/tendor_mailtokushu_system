import { cn } from '@/lib/utils'
import type { OrgType } from '@/lib/org/service'

export const ORG_TYPE_LABEL: Record<OrgType, string> = { hq: 'フランチャイズ本部', multi: '複数店舗の企業', single: '1店舗の企業' }

/** 企業の種類の目印（本部／複数店舗／1店舗） */
export function OrgTypeBadge({ type, className }: { type: OrgType; className?: string }) {
  return (
    <span className={cn('rounded-full border px-2 py-0.5 text-xs font-normal',
      type === 'hq' ? 'border-primary bg-primary/10 text-foreground' : type === 'multi' ? 'bg-muted text-foreground' : 'text-muted-foreground', className)}>
      {ORG_TYPE_LABEL[type]}
    </span>
  )
}
