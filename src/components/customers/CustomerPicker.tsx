'use client';
import { useEffect, useId, useState, useTransition } from 'react';
import { Field } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/primitives';
import { initials } from '@/lib/format';
import { createCustomerInlineAction, searchCustomers } from '@/modules/customers/actions';
import { normalizePkPhone, searchQueryKind } from '@/modules/customers/phone';
import type { CustomerHit, CustomerMatch } from '@/modules/customers/types';

/**
 * Prototype booking "Customer identification" block (`customerPicker` + `renderCustomerPicker()` +
 * `submitInlineCustomer()`), backed by the minimal search RPC: results carry only id, name and masked
 * phone (customer.search_minimal). Reused by FEAT-014 booking and quick booking via `onSelect`.
 */
export function CustomerPicker({
  tenant,
  canCreate,
  onSelect,
}: {
  tenant: string;
  canCreate: boolean;
  onSelect?: (customer: CustomerHit) => void;
}) {
  const toast = useToast();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CustomerHit[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<CustomerHit | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', email: '', marketingOptIn: false });
  const [formError, setFormError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<{
    kind: 'duplicate' | 'phone_in_use';
    matches: CustomerMatch[];
  } | null>(null);
  const [pending, startTransition] = useTransition();
  const [active, setActive] = useState(-1);
  const [closed, setClosed] = useState(false);

  const kind = searchQueryKind(query);
  useEffect(() => {
    if (!kind || selected) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      const res = await searchCustomers({ tenant, query });
      if (cancelled) return; // stale: the query changed meanwhile
      setSearching(false);
      setActive(-1);
      if (res.ok) {
        setResults(res.data);
        setSearchError(null);
      } else {
        setResults(null);
        setSearchError(res.error);
      }
    }, 500);
    return () => {
      clearTimeout(timer);
      cancelled = true; // invalidates a request still in flight
    };
  }, [kind, query, selected, tenant]);

  function choose(hit: CustomerHit) {
    setSelected(hit);
    setShowForm(false);
    setPrompt(null);
    onSelect?.(hit);
  }

  function openForm() {
    setShowForm(true);
    setFormError(null);
    setPrompt(null);
    // Prototype: a typed phone number pre-fills the new customer's phone.
    if (!form.phone && kind === 'phone' && normalizePkPhone(query))
      setForm((f) => ({ ...f, phone: query.trim() }));
  }

  function save(confirmSharedPhone = false) {
    if (pending) return;
    setFormError(null);
    startTransition(async () => {
      const res = await createCustomerInlineAction({ tenant, ...form, confirmSharedPhone });
      if (!res.ok) {
        setFormError(res.error);
        return;
      }
      const out = res.data;
      if ('matches' in out) {
        setPrompt({ kind: out.status, matches: out.matches });
        return;
      }
      const hit = {
        id: out.customer.id,
        name: out.customer.name,
        phoneMasked: out.customer.phoneMasked ?? '',
      };
      toast('Customer added and selected');
      setForm({ name: '', phone: '', email: '', marketingOptIn: false });
      setQuery(`${hit.name} · ${hit.phoneMasked}`);
      choose(hit);
    });
  }

  const showResults = !selected && kind !== null && !closed;
  const optionId = (i: number) => `${listId}-option-${i}`;

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    const count = results?.length ?? 0;
    if (e.key === 'Escape') {
      setClosed(true);
      setActive(-1);
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && count > 0) {
      e.preventDefault();
      setClosed(false);
      setActive((i) => (e.key === 'ArrowDown' ? (i + 1) % count : (i <= 0 ? count : i) - 1));
    } else if (e.key === 'Enter' && showResults && results && active >= 0 && results[active]) {
      e.preventDefault();
      const c = results[active];
      setQuery(`${c.name} · ${c.phoneMasked}`);
      choose(c);
    }
  }

  return (
    <div className="booking-customer-block">
      <div className="booking-section-title">
        <Icon name="users" size={17} /> Customer identification{' '}
        <span className="muted tiny">Search a mobile number or name</span>
      </div>
      <div className="customer-search-box">
        <Icon name="search" size={16} />
        <input
          className="input"
          role="combobox"
          aria-label="Search customers by phone number or name"
          aria-controls={listId}
          aria-expanded={showResults}
          aria-autocomplete="list"
          aria-activedescendant={showResults && active >= 0 ? optionId(active) : undefined}
          onKeyDown={onKeyDown}
          autoComplete="off"
          maxLength={60}
          placeholder="Enter phone number (e.g. 0320...) or name"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(null);
            setClosed(false);
            setActive(-1);
            // never show (or keyboard-select from) results of an earlier query
            setResults(null);
            setSearchError(null);
            if (!searchQueryKind(e.target.value)) setSearching(false);
          }}
        />
      </div>
      <div className="booking-selected" aria-live="polite">
        {selected ? (
          <>
            <Icon name="check" size={14} /> Selected: <strong>{selected.name}</strong> ·{' '}
            {selected.phoneMasked}
          </>
        ) : query.trim() && !kind ? (
          'Type the full phone number or at least 2 letters of the name.'
        ) : (
          'Choose an existing customer or add a new one below.'
        )}
      </div>
      <div
        id={listId}
        role="listbox"
        aria-label="Matching customers"
        className={`customer-results ${showResults ? '' : 'hide'}`}
      >
        {searchError ? (
          <div className="picker-empty" role="alert">
            {searchError}
          </div>
        ) : searching && !results ? (
          <div className="picker-empty">Searching…</div>
        ) : results && results.length ? (
          results.map((c, i) => (
            <button
              key={c.id}
              id={optionId(i)}
              type="button"
              tabIndex={-1}
              className="customer-hit"
              role="option"
              aria-selected={i === active}
              style={i === active ? { background: '#edf8f4' } : undefined}
              onClick={() => {
                setQuery(`${c.name} · ${c.phoneMasked}`);
                choose(c);
              }}
            >
              <span className="avatar">{initials(c.name)}</span>
              <span className="customer-hit-info">
                <strong>{c.name}</strong>
                <small>{c.phoneMasked}</small>
              </span>
              <Icon name="check" size={15} />
            </button>
          ))
        ) : results ? (
          <div className="picker-empty">
            {canCreate ? 'No matching customers. Add a new customer below.' : 'No matching customers.'}
          </div>
        ) : null}
      </div>
      {canCreate ? (
        <>
          <Button variant="soft" size="sm" icon="userplus" style={{ marginTop: 9 }} onClick={openForm}>
            Add new customer without leaving booking
          </Button>
          {showForm ? (
            <form
              className="inline-customer-form"
              aria-label="New customer"
              onSubmit={(e) => {
                e.preventDefault();
                save(false);
              }}
            >
              <div className="booking-section-title">New customer</div>
              {formError ? (
                <div className="warning-box" role="alert" style={{ marginBottom: 12 }}>
                  {formError}
                </div>
              ) : null}
              {prompt ? (
                <InlinePrompt
                  prompt={prompt}
                  pending={pending}
                  onConfirm={() => save(true)}
                  onPick={(m) => {
                    setQuery(`${m.name} · ${m.phoneMasked}`);
                    choose(m);
                  }}
                />
              ) : null}
              <div className="form-grid">
                <Field
                  name="name"
                  label="Customer full name"
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
                <Field
                  name="phone"
                  label="Mobile / family phone"
                  type="tel"
                  required
                  maxLength={30}
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
                <Field
                  name="email"
                  label="Email (optional)"
                  type="email"
                  maxLength={254}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
                <div className="field">
                  <label>
                    <input
                      type="checkbox"
                      name="marketingOptIn"
                      checked={form.marketingOptIn}
                      onChange={(e) => setForm({ ...form, marketingOptIn: e.target.checked })}
                      style={{
                        width: 18,
                        height: 18,
                        accentColor: '#087f78',
                        marginRight: 8,
                        verticalAlign: 'middle',
                      }}
                    />
                    Marketing opt-in (explicit consent)
                  </label>
                </div>
              </div>
              <div className="inline-form-actions">
                <Button variant="" size="sm" onClick={() => setShowForm(false)} disabled={pending}>
                  Cancel
                </Button>
                <Button size="sm" type="submit" disabled={pending}>
                  {pending ? 'Saving…' : 'Save & select customer'}
                </Button>
              </div>
            </form>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function InlinePrompt({
  prompt,
  pending,
  onConfirm,
  onPick,
}: {
  prompt: { kind: 'duplicate' | 'phone_in_use'; matches: CustomerMatch[] };
  pending: boolean;
  onConfirm: () => void;
  onPick: (m: CustomerMatch) => void;
}) {
  const active = prompt.matches.filter((m) => m.status === 'active');
  return (
    <div className="warning-box" role="alert" style={{ marginBottom: 12 }}>
      <strong>
        {prompt.kind === 'duplicate'
          ? 'This customer already exists.'
          : 'This phone number already belongs to another customer.'}
      </strong>{' '}
      {prompt.kind === 'duplicate'
        ? 'Select the existing record instead of creating a copy.'
        : 'Families can share one number. Select an existing customer, or save a separate record.'}
      {active.length ? (
        <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {active.map((m) => (
            <Button key={m.id} variant="" size="sm" onClick={() => onPick(m)}>
              Select {m.name} · {m.phoneMasked}
            </Button>
          ))}
        </div>
      ) : null}
      {prompt.kind === 'phone_in_use' ? (
        <div style={{ marginTop: 8 }}>
          <Button size="sm" onClick={onConfirm} disabled={pending}>
            Save as a separate customer
          </Button>
        </div>
      ) : null}
    </div>
  );
}
