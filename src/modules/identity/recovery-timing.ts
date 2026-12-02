export const RESEND_COOLDOWN_SECONDS = 60;
export const RECOVERY_WINDOW_SECONDS = 60 * 60;

export function nextRecoveryWindow(nowMs: number) {
  const windowMs = RECOVERY_WINDOW_SECONDS * 1000;
  return (Math.floor(nowMs / windowMs) + 1) * windowMs;
}

export function secondsUntil(deadline: number, nowMs: number) {
  return Math.max(0, Math.ceil((deadline - nowMs) / 1000));
}

export function formatRecoveryCountdown(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
