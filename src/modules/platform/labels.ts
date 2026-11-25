export const PLAN_LABEL: Record<string, string> = {
  starter: 'Starter',
  growth: 'Growth',
  enterprise: 'Enterprise',
};

export function joinedLabel(iso: string): string {
  return new Date(iso).toLocaleDateString('en-PK', {
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Karachi',
  });
}
