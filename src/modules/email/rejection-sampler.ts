/**
 * Per-instance fixed-window counter: at most `max` events per `windowMs`. Used to sample the audit of
 * refused webhook calls so a flood of forged requests doesn't turn into a database write per request
 * (review MN-7). Best effort: each server instance has its own window; the database caps again.
 */
export class RejectionSampler {
  private windowStart = 0;
  private count = 0;

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  allow(): boolean {
    const t = this.now();
    if (t - this.windowStart >= this.windowMs) {
      this.windowStart = t;
      this.count = 0;
    }
    if (this.count >= this.max) return false;
    this.count += 1;
    return true;
  }
}
