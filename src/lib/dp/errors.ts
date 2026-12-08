export class DpError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

/** 操作の文脈（誰が・どこから）。履歴に残す */
export interface DpCtx {
  memberId: number
  memberName: string
  role: 'admin' | 'sales'
  via: 'screen' | 'mcp' | 'gpt' | 'system'
}
