/** Proves storage quota has been checked and approved by checkStorageQuota */
export class QuotaApproved {
  readonly userId: string
  readonly approvedSize: number

  private constructor(userId: string, approvedSize: number) {
    this.userId = userId
    this.approvedSize = approvedSize
  }

  static _create(userId: string, approvedSize: number): QuotaApproved {
    return new QuotaApproved(userId, approvedSize)
  }
}
