// Release integrity tests. Only run on a disposable local CI database; fixtures include immutable ledgers.
// This script never contacts Supabase/Vercel cloud projects or sends provider requests.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const { Client } = pg;
const url = new URL(process.env.E2E_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres');
if (
  process.env.SERVICEOPS_DISPOSABLE_DB !== '1' ||
  process.env.CI !== 'true' ||
  !['127.0.0.1', 'localhost'].includes(url.hostname)
) {
  throw new Error('Release concurrency tests require a disposable local CI database');
}

const ids = Object.fromEntries(
  [
    'user',
    'tenant',
    'branch',
    'membership',
    'customer',
    'category',
    'service',
    'staff',
    'staff2',
    'type',
    'room',
  ].map((key) => [key, randomUUID()]),
);
const claims = JSON.stringify({ sub: ids.user, role: 'authenticated', aal: 'aal2' });
const admin = new Client({ connectionString: url.href });
await admin.connect();

async function beginActor(client) {
  await client.query('begin');
  await client.query("set local lock_timeout = '10s'");
  await client.query("set local statement_timeout = '20s'");
  await client.query('set local role authenticated');
  await client.query("select set_config('request.jwt.claims',$1,true)", [claims]);
}

async function actorTransaction(sql, params) {
  const client = new Client({ connectionString: url.href });
  await client.connect();
  try {
    await beginActor(client);
    const result = await client.query(sql, params);
    // Keep the first successful lock long enough for the competing session to overlap.
    await new Promise((resolve) => setTimeout(resolve, 75));
    await client.query('commit');
    return result.rows[0]?.result;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

function exactlyOne(results, expectedError, label) {
  const successes = results.filter((result) => result.status === 'fulfilled');
  const failures = results.filter((result) => result.status === 'rejected');
  assert.equal(successes.length, 1, label + ': expected one success');
  assert.equal(failures.length, 1, label + ': expected one rejection');
  assert.equal(failures[0].reason.message, expectedError);
  console.log('PASS ' + label);
  return successes[0].value;
}

try {
  const guard = await admin.query(
    "select current_setting('app.settings.jwt_secret',true) = 'super-secret-jwt-token-with-at-least-32-characters-long' as local",
  );
  assert.equal(guard.rows[0].local, true, 'refuse a non-development database');
  await admin.query('begin');
  await admin.query(
    "insert into auth.users(id,email,aud,role) values($1,$2,'authenticated','authenticated')",
    [ids.user, ids.user + '@release-test.invalid'],
  );
  await admin.query(
    "insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values(gen_random_uuid(),$1,'totp','verified',now(),now())",
    [ids.user],
  );
  await admin.query(
    "insert into public.tenants(id,slug,name,industry,status) values($1,$2,'Synthetic release race','Dental Clinic','active')",
    [ids.tenant, 'release-race-' + ids.tenant.slice(0, 8)],
  );
  await admin.query(
    "insert into public.branches(id,tenant_id,name,city,opens_at,closes_at) values($1,$2,'Race branch','Lahore','09:00','20:00')",
    [ids.branch, ids.tenant],
  );
  await admin.query('insert into public.memberships(id,tenant_id,user_id) values($1,$2,$3)', [
    ids.membership,
    ids.tenant,
    ids.user,
  ]);
  await admin.query(
    "insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) select $1,$2,id,null from public.roles where tenant_id is null and key='business_admin'",
    [ids.tenant, ids.membership],
  );
  await admin.query(
    "insert into public.customers(id,tenant_id,full_name,phone_e164) values($1,$2,'Synthetic customer','+923001119999')",
    [ids.customer, ids.tenant],
  );
  await admin.query(
    "insert into public.service_categories(id,tenant_id,name) values($1,$2,'Race category')",
    [ids.category, ids.tenant],
  );
  await admin.query(
    "insert into public.services(id,tenant_id,category_id,name,duration_minutes,price_paisa) values($1,$2,$3,'Race service',30,500000)",
    [ids.service, ids.tenant, ids.category],
  );
  await admin.query('insert into public.service_branches(tenant_id,service_id,branch_id) values($1,$2,$3)', [
    ids.tenant,
    ids.service,
    ids.branch,
  ]);
  for (const staff of [ids.staff, ids.staff2]) {
    await admin.query(
      "insert into public.staff_profiles(id,tenant_id,display_name,bookable) values($1,$2,'Synthetic provider',true)",
      [staff, ids.tenant],
    );
    await admin.query('insert into public.staff_branches(tenant_id,staff_id,branch_id) values($1,$2,$3)', [
      ids.tenant,
      staff,
      ids.branch,
    ]);
    await admin.query(
      "insert into public.staff_working_hours(tenant_id,staff_id,branch_id,weekday,starts_at,ends_at) select $1,$2,$3,d,'09:00','18:00' from generate_series(1,7) d",
      [ids.tenant, staff, ids.branch],
    );
  }
  await admin.query("insert into public.resource_types(id,tenant_id,name) values($1,$2,'Race resource')", [
    ids.type,
    ids.tenant,
  ]);
  await admin.query(
    "insert into public.resources(id,tenant_id,branch_id,resource_type_id,name,capacity) values($1,$2,$3,$4,'Race chair',1)",
    [ids.room, ids.tenant, ids.branch, ids.type],
  );
  await admin.query(
    'insert into public.service_resource_requirements(tenant_id,service_id,resource_type_id,quantity) values($1,$2,$3,1)',
    [ids.tenant, ids.service, ids.type],
  );
  await admin.query('commit');

  const time = await admin.query(
    "select (((now() at time zone 'Asia/Karachi')::date + 10)::timestamp + interval '10 hours') at time zone 'Asia/Karachi' as first, (((now() at time zone 'Asia/Karachi')::date + 10)::timestamp + interval '11 hours') at time zone 'Asia/Karachi' as second",
  );
  const { first, second } = time.rows[0];
  const book = (staff, starts) =>
    actorTransaction("select public.create_appointment($1,$2,$3,$4,$5,$6,'reception','') as result", [
      ids.tenant,
      ids.branch,
      ids.customer,
      ids.service,
      staff,
      starts,
    ]);
  const appointment = exactlyOne(
    await Promise.allSettled([book(ids.staff, first), book(ids.staff, first)]),
    'staff_conflict',
    'concurrent same-provider booking',
  );
  const secondAppointment = exactlyOne(
    await Promise.allSettled([book(ids.staff, second), book(ids.staff2, second)]),
    'resource_conflict',
    'concurrent shared-resource booking',
  );
  const bookings = await admin.query(
    'select count(*)::int as n from public.appointments where tenant_id=$1',
    [ids.tenant],
  );
  assert.equal(bookings.rows[0].n, 2);
  const allocations = await admin.query(
    'select count(*)::int as n from public.appointment_resources where tenant_id=$1',
    [ids.tenant],
  );
  assert.equal(allocations.rows[0].n, 2);

  const cancelled = new Client({ connectionString: url.href });
  const paying = new Client({ connectionString: url.href });
  let pendingPayment;
  try {
    await Promise.all([cancelled.connect(), paying.connect()]);
    await Promise.all([beginActor(cancelled), beginActor(paying)]);
    const booking = await admin.query('select version from public.appointments where id=$1', [
      secondAppointment,
    ]);
    await cancelled.query("select public.change_appointment_status($1,'cancelled',$2)", [
      secondAppointment,
      booking.rows[0].version,
    ]);

    pendingPayment = paying
      .query("select public.record_appointment_payment($1,100000,'cash',$2,null)", [
        secondAppointment,
        randomUUID(),
      ])
      .then(
        () => null,
        (error) => error.message,
      );
    let waitsForCancellation = false;
    for (let check = 0; check < 40 && !waitsForCancellation; check++) {
      const locked = await admin.query('select $2::int = any(pg_blocking_pids($1)) as blocked', [
        paying.processID,
        cancelled.processID,
      ]);
      waitsForCancellation = locked.rows[0].blocked;
      if (!waitsForCancellation) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(waitsForCancellation, true, 'payment must wait for the appointment status transaction');
    await cancelled.query('commit');
    assert.equal(await pendingPayment, 'booking_not_payable');
  } finally {
    await cancelled.query('rollback').catch(() => {});
    await pendingPayment;
    await paying.query('rollback').catch(() => {});
    await Promise.all([cancelled.end(), paying.end()]);
  }
  const cancelledLedger = await admin.query(
    `select a.status, i.paid_paisa::int as paid,
      (select count(*)::int from public.payment_records p where p.invoice_id=i.id) as payments
      from public.appointments a join public.invoices i on i.appointment_id=a.id where a.id=$1`,
    [secondAppointment],
  );
  assert.deepEqual(cancelledLedger.rows[0], { status: 'cancelled', paid: 0, payments: 0 });
  console.log('PASS payment eligibility follows a concurrently committed cancellation');

  const pay = (amount, key) =>
    actorTransaction("select public.record_appointment_payment($1,$2,'cash',$3,null) as result", [
      appointment,
      amount,
      key,
    ]);
  const paymentKey = randomUUID();
  const duplicate = await Promise.all([pay(100000, paymentKey), pay(100000, paymentKey)]);
  assert.equal(duplicate[0].payment_id, duplicate[1].payment_id);
  console.log('PASS concurrent payment idempotency');
  const payment = exactlyOne(
    await Promise.allSettled([pay(300000, randomUUID()), pay(300000, randomUUID())]),
    'payment_exceeds_balance',
    'concurrent overpayment protection',
  );
  const refund = (amount, key) =>
    actorTransaction("select public.record_payment_refund($1,$2,$3,'Synthetic refund',$4) as result", [
      ids.tenant,
      payment.payment_id,
      amount,
      key,
    ]);
  exactlyOne(
    await Promise.allSettled([refund(200000, randomUUID()), refund(200000, randomUUID())]),
    'refund_exceeds_payment',
    'concurrent over-refund protection',
  );
  const refundKey = randomUUID();
  const duplicateRefunds = await Promise.all([refund(100000, refundKey), refund(100000, refundKey)]);
  assert.ok(duplicateRefunds[0].refund_id);
  assert.equal(duplicateRefunds[0].refund_id, duplicateRefunds[1].refund_id);
  console.log('PASS concurrent refund idempotency');
  const ledger = await admin.query(
    `select i.paid_paisa::int as paid,
      (select count(*)::int from public.payment_records p where p.invoice_id=i.id) as payments,
      (select count(*)::int from public.payment_refunds r where r.invoice_id=i.id) as refunds,
      (select sum(amount_paisa)::int from public.payment_refunds r where r.invoice_id=i.id) as refunded
      from public.invoices i where i.appointment_id=$1`,
    [appointment],
  );
  assert.deepEqual(ledger.rows[0], { paid: 100000, payments: 2, refunds: 2, refunded: 300000 });
  console.log('PASS invoice and immutable ledger consistency');

  const inventory = (payload) =>
    actorTransaction('select public.inventory_command($1,$2,$3,$4::jsonb) as result', [
      ids.tenant,
      ids.branch,
      randomUUID(),
      JSON.stringify(payload),
    ]);
  const itemId = await inventory({
    op: 'item',
    sku: 'RACE-STOCK',
    name: 'Synthetic item',
    unit: 'piece',
    reorder: 1,
  });
  await inventory({
    op: 'adjust',
    itemId,
    delta: 10,
    kind: 'adjustment',
    reason: 'Synthetic starting stock',
  });
  const consume = () =>
    inventory({ op: 'adjust', itemId, delta: -7, kind: 'consumption', reason: 'Synthetic service use' });
  exactlyOne(
    await Promise.allSettled([consume(), consume()]),
    'insufficient_or_invalid_stock',
    'concurrent inventory overspend protection',
  );
  const stock = await admin.query(
    `select i.on_hand, (select sum(delta)::int from public.inventory_movements where item_id=i.id) as ledger
      from public.inventory_items i where i.id=$1`,
    [itemId],
  );
  assert.deepEqual(stock.rows[0], { on_hand: 3, ledger: 3 });
  console.log('PASS inventory balance and ledger consistency');

  // Measure a selective authenticated item-history query with 10,000 unrelated synthetic movements.
  // Keep warm-cache observations separate from end-to-end request latency or throughput.
  const warmups = 5;
  const sampleCount = 100;
  const server = await admin.query('show server_version');
  await admin.query('begin');
  await admin.query("set local statement_timeout = '5s'");
  await admin.query(
    `insert into public.inventory_items(tenant_id,branch_id,sku,name,unit,on_hand)
      select $1,$2,'PERF-'||g,'Synthetic profile item','piece',100 from generate_series(1,100) g`,
    [ids.tenant, ids.branch],
  );
  await admin.query(
    `insert into public.inventory_movements(tenant_id,branch_id,item_id,delta,kind,reason,recorded_by,created_at)
      select i.tenant_id,i.branch_id,i.id,1,'adjustment','Synthetic profile sample',$3,now()-make_interval(mins=>g)
      from public.inventory_items i cross join generate_series(1,100) g
      where i.tenant_id=$1 and i.branch_id=$2 and i.sku like 'PERF-%'`,
    [ids.tenant, ids.branch, ids.user],
  );
  await admin.query('analyze public.inventory_movements');
  await admin.query('set local role authenticated');
  await admin.query("select set_config('request.jwt.claims',$1,true)", [claims]);

  const profileSample = async () => {
    const profile = await admin.query(
      `explain (analyze,buffers,format json)
        select id,delta from public.inventory_movements
        where tenant_id=$1 and branch_id=$2 and item_id=$3
        order by created_at desc limit 30`,
      [ids.tenant, ids.branch, itemId],
    );
    const measurement = profile.rows[0]['QUERY PLAN'][0];
    const plan = measurement.Plan;
    const scan = plan.Plans.find((node) => node['Index Name'] === 'inventory_movements_item_history_idx');
    assert.ok(scan, 'item history should use the intended index');
    assert.equal(plan['Actual Rows'], 2);
    return {
      executionMs: measurement['Execution Time'],
      planningMs: measurement['Planning Time'],
      plan: {
        nodeType: plan['Node Type'],
        rowCount: plan['Actual Rows'],
        scanType: scan['Node Type'],
        index: scan['Index Name'],
        sharedHitBlocks: plan['Shared Hit Blocks'],
        sharedReadBlocks: plan['Shared Read Blocks'],
      },
    };
  };
  for (let sample = 0; sample < warmups; sample++) await profileSample();
  const samples = [];
  for (let sample = 0; sample < sampleCount; sample++) samples.push(await profileSample());
  samples.sort((a, b) => a.executionMs - b.executionMs);
  const planningTimes = samples.map((sample) => sample.planningMs).sort((a, b) => a - b);
  const p95 = samples[94];
  console.log(
    'PASS indexed inventory history, 10000 synthetic rows: ' +
      JSON.stringify({
        postgresVersion: server.rows[0].server_version,
        role: 'authenticated',
        warmups,
        sampleCount,
        quantileMethod: 'nearest rank',
        executionMs: { p50: samples[49].executionMs, p95: p95.executionMs, p99: samples[98].executionMs },
        planningMs: { p50: planningTimes[49], p95: planningTimes[94], p99: planningTimes[98] },
        executionP95Plan: p95.plan,
      }),
  );
  await admin.query('rollback');
} finally {
  await admin.query('rollback').catch(() => {});
  await admin.end();
}
