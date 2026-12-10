/** In-memory failed sign-in accounting for the server-password form. */

/** Failed attempts one remote address may spend inside one window. */
const MAX_FAILURES = 10
/** Window over which one address's failures accumulate. */
const WINDOW_MILLISECONDS = 10 * 60 * 1000
/** Setback added per consecutive failure before a refusal is answered. */
const SETBACK_STEP_MILLISECONDS = 25
/** Consecutive failures at which the setback stops growing. */
const SETBACK_STEPS = 4

interface Attempts {
  failures: number
  windowStart: number
}

/**
 * Count failed sign-ins per remote address and pace the refusals the form
 * answers. Counting is process-local and belongs to one plugin activation;
 * unloading the plugin drops every record.
 */
export class LoginLimiter {
  private readonly attempts = new Map<string, Attempts>()

  /**
   * Whether one address already spent its failure budget.
   * @param address - remote address of the submitted form, or `unknown` without one.
   * @param now - current epoch milliseconds.
   * @returns true when the attempt must be refused without comparing the password.
   */
  exceeded(address: string, now: number): boolean {
    const entry = this.attempts.get(address)
    if (entry === undefined || now - entry.windowStart >= WINDOW_MILLISECONDS) return false
    return entry.failures >= MAX_FAILURES
  }

  /**
   * Record one failed attempt and derive its setback.
   * @param address - remote address of the submitted form, or `unknown` without one.
   * @param now - current epoch milliseconds.
   * @returns milliseconds to wait before answering the refusal.
   */
  recordFailure(address: string, now: number): number {
    this.prune(now)
    const entry = this.attempts.get(address)
    if (entry === undefined || now - entry.windowStart >= WINDOW_MILLISECONDS) {
      this.attempts.set(address, { failures: 1, windowStart: now })
      return SETBACK_STEP_MILLISECONDS
    }
    entry.failures += 1
    return Math.min(entry.failures, SETBACK_STEPS) * SETBACK_STEP_MILLISECONDS
  }

  /**
   * Forget one address's failures after it signs in.
   * @param address - remote address that supplied the correct password.
   */
  clearAddress(address: string): void {
    this.attempts.delete(address)
  }

  /** Drop every record; the plugin calls this when it unloads. */
  clear(): void {
    this.attempts.clear()
  }

  private prune(now: number): void {
    for (const [address, entry] of this.attempts) {
      if (now - entry.windowStart >= WINDOW_MILLISECONDS) this.attempts.delete(address)
    }
  }
}
