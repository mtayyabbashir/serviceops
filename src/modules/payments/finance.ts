export const pkr = (paisa: number) =>
  new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR' }).format(paisa / 100);

export function businessDay(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function validDay(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

export function dayBounds(day: string): [string, string] {
  if (!validDay(day)) throw new Error('Invalid business date');
  const start = new Date(`${day}T00:00:00+05:00`);
  return [start.toISOString(), new Date(start.getTime() + 86400000).toISOString()];
}

export function cashVariance(opening: number, received: number, refunded: number, counted: number) {
  return counted - (opening + received - refunded);
}
