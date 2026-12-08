'use client';

import { useId, useState } from 'react';
import { Card } from '@/components/ui/primitives';
import { coverage, groupLabel, reportValue, type ReportRow } from '@/modules/analytics/service';

const measures = [
  {
    section: 'appointments',
    metric: 'appointments',
    domain: 'appointments',
    label: 'Daily appointments',
    daily: true,
  },
  {
    section: 'daily collections',
    metric: 'appointment payments',
    domain: 'finance',
    label: 'Daily appointment collections',
    daily: true,
  },
  {
    section: 'daily collections',
    metric: 'appointment refunds',
    domain: 'finance',
    label: 'Daily appointment refunds',
    daily: true,
  },
  {
    section: 'branch performance',
    metric: 'appointments',
    domain: 'appointments',
    label: 'Appointments by branch',
    daily: false,
  },
  {
    section: 'services',
    metric: 'completed',
    domain: 'appointments',
    label: 'Completed appointments by service',
    daily: false,
  },
  {
    section: 'payment methods',
    metric: 'gross collections',
    domain: 'finance',
    label: 'Collections by payment method',
    daily: false,
  },
  {
    section: 'workforce',
    metric: 'completed appointments',
    domain: 'workforce',
    label: 'Provider performance',
    daily: false,
  },
  { section: 'crm sources', metric: 'leads', domain: 'crm', label: 'Lead sources', daily: false },
] as const;

const short = (v: number) =>
  new Intl.NumberFormat('en-PK', { notation: 'compact', maximumFractionDigits: 1 }).format(v);

function niceStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const n = Math.max(raw, 1) / power;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * power;
}

export function AnalyticsCharts({ rows, from, to }: { rows: ReportRow[]; from: string; to: string }) {
  const enabled = measures.filter(
    (m) =>
      coverage(rows, m.domain) > 0 &&
      (m.metric !== 'appointment refunds' ||
        rows.some(
          (r) => r.section === 'finance' && r.group_name === 'Appointment payments' && r.metric === 'refunds',
        )),
  );
  const [selection, setSelection] = useState<string>(enabled[0]?.label ?? '');
  const [focus, setFocus] = useState<number | null>(null);
  const [top, setTop] = useState(10);
  const titleId = useId();
  const metric = enabled.find((m) => m.label === selection) ?? enabled[0];
  if (!metric) return null;
  const source = rows.filter(
    (r) =>
      r.section === (metric.label === 'Daily appointments' ? 'daily appointments' : metric.section) &&
      r.metric === metric.metric,
  );
  const daily = metric.daily;
  const map = new Map(source.map((r) => [r.group_name, r]));
  const unit = source[0]?.unit ?? (metric.section === 'daily collections' ? 'paisa' : 'count');
  const days: ReportRow[] = [];
  if (daily) {
    for (let d = Date.parse(from); d <= Date.parse(to) && days.length < 366; d += 86400000) {
      const name = new Date(d).toISOString().slice(0, 10);
      days.push(
        map.get(name) ?? { section: metric.section, group_name: name, metric: metric.metric, unit, value: 0 },
      );
    }
  }
  const items = daily ? days : [...source].sort((a, b) => Number(b.value) - Number(a.value)).slice(0, top);
  const amount = (r: ReportRow) => Number(r.value) / (r.unit === 'paisa' ? 100 : 1);
  // Round the axis up to a 1/2/5 step so the four gridlines show whole numbers (no "0.75 appointments").
  const step = niceStep(Math.max(1, ...items.map(amount)) / 4);
  const max = step * 4;
  const barMax = Math.max(1, ...items.map(amount));
  const plot = { left: 58, top: 20, width: 602, height: 180 };
  const x = (i: number) =>
    plot.left + (items.length === 1 ? plot.width / 2 : (i * plot.width) / Math.max(1, items.length - 1));
  const y = (r: ReportRow) => plot.top + plot.height * (1 - amount(r) / max);
  const points = items.map((r, i) => x(i) + ',' + y(r)).join(' ');
  const focused = focus === null ? undefined : items[focus];
  return (
    <Card
      title="Visual analytics"
      subtitle="Explore daily trends and compare categories using the current date and branch filters."
    >
      <div className="toolbar">
        <label>
          Chart
          <select
            className="input"
            value={metric.label}
            onChange={(e) => {
              setSelection(e.target.value);
              setFocus(null);
            }}
          >
            {enabled.map((m) => (
              <option key={m.label}>{m.label}</option>
            ))}
          </select>
        </label>
        {!daily ? (
          <label>
            Show
            <select className="input" value={top} onChange={(e) => setTop(Number(e.target.value))}>
              <option value={5}>Top 5</option>
              <option value={10}>Top 10</option>
              <option value={25}>Top 25</option>
            </select>
          </label>
        ) : null}
      </div>
      {items.length === 0 ? (
        <p>No observations for this metric.</p>
      ) : daily ? (
        <>
          <svg viewBox="0 0 690 240" width="100%" role="img" aria-labelledby={titleId}>
            <title id={titleId}>
              {metric.label} in {unit === 'paisa' ? 'PKR' : unit}
            </title>
            {[0, 1, 2, 3, 4].map((i) => {
              const yy = plot.top + (plot.height * i) / 4;
              return (
                <g key={i}>
                  <line
                    x1={plot.left}
                    x2={plot.left + plot.width}
                    y1={yy}
                    y2={yy}
                    stroke="currentColor"
                    opacity=".15"
                  />
                  <text x={plot.left - 8} y={yy + 4} textAnchor="end" fontSize="11" fill="currentColor">
                    {short(max * (1 - i / 4))}
                  </text>
                </g>
              );
            })}
            <polyline points={points} fill="none" stroke="#087f78" strokeWidth="3" strokeLinejoin="round" />
            {items.length <= 62
              ? items.map((r, i) => (
                  <circle key={r.group_name} cx={x(i)} cy={y(r)} r={focus === i ? 5 : 2.5} fill="#087f78" />
                ))
              : null}
            {focused && focus !== null ? (
              <>
                <line
                  x1={x(focus)}
                  x2={x(focus)}
                  y1={plot.top}
                  y2={plot.top + plot.height}
                  stroke="currentColor"
                  strokeDasharray="4 4"
                />
                <circle cx={x(focus)} cy={y(focused)} r="5" fill="#087f78" />
              </>
            ) : null}
            {[...new Set([0, Math.floor((items.length - 1) / 2), items.length - 1])].map((i) => (
              <text
                key={i}
                x={x(i)}
                y={224}
                fontSize="11"
                textAnchor={i === 0 ? 'start' : i === items.length - 1 ? 'end' : 'middle'}
                fill="currentColor"
              >
                {items[i]?.group_name}
              </text>
            ))}
          </svg>
          <label>
            Inspect date
            <input
              type="range"
              min="0"
              max={items.length - 1}
              value={focus ?? items.length - 1}
              onChange={(e) => setFocus(Number(e.target.value))}
            />
          </label>
          <p role="status">
            {(focused ?? items[items.length - 1])?.group_name}:{' '}
            {reportValue(focused ?? items[items.length - 1]!)}
          </p>
        </>
      ) : (
        <div>
          {items.map((r) => (
            <div key={r.group_name} style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <span>{groupLabel(r, source)}</span>
                <strong>{reportValue(r)}</strong>
              </div>
              <div aria-hidden="true" style={{ height: 10, background: '#edf1f2', borderRadius: 5 }}>
                <div
                  style={{
                    width: Math.max(0, (amount(r) / barMax) * 100) + '%',
                    height: '100%',
                    background: '#087f78',
                    borderRadius: 5,
                  }}
                />
              </div>
            </div>
          ))}
          {source.length > items.length ? (
            <p>
              Showing {items.length} of {source.length} categories. All rows remain in the report tables and
              CSV.
            </p>
          ) : null}
        </div>
      )}
      <p>Charts show the same permitted data as the report tables below; values are not forecasts.</p>
    </Card>
  );
}
