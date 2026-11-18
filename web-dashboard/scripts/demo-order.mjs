// Rehearsal helper: plays the controller and kitchen roles from a terminal, so one phone
// (waiter + watch) and the web dashboard can be tested without extra devices.
//
//   npm run demo -- create [table]            create a 3-station order (default table 12)
//   npm run demo -- create-grill [table]      create a Grill-only order (2x Beef Burger)
//   npm run demo -- ready <order#> <station>  accept + mark ready the station's lines (grill|fryer|pastry|all)
//   npm run demo -- status [order#]           show active orders, or one order
//   npm run demo -- cancel <order#>           cancel an order
//   npm run demo -- accept <order#> <station> accept a station's lines (status Preparing) without marking ready
//   npm run demo -- ack <order#>              waiter acknowledges a ready order
//   npm run demo -- pickup <order#>           waiter confirms pickup
//   npm run demo -- fill                      create one order in every status, for testing
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const env = Object.fromEntries(
  readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
);
const PASSWORD = process.env.KS360_DEMO_PASSWORD ?? env.VITE_DEMO_PASSWORD;
if (!PASSWORD) {
  console.error('Set VITE_DEMO_PASSWORD in web-dashboard/.env.local (or KS360_DEMO_PASSWORD in the environment).');
  process.exit(1);
}

async function as(role) {
  const c = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await c.auth.signInWithPassword({ email: `${role}@kitchensync360.com`, password: PASSWORD });
  if (error) throw new Error(`${role} sign-in failed: ${error.message}`);
  return c;
}

const must = ({ data, error }, what) => {
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
};

async function findOrder(c, number) {
  const rows = must(
    await c.from('orders').select('*, order_items(*)').eq('order_number', Number(number)).limit(1),
    'lookup',
  );
  if (!rows.length) throw new Error(`Order #${number} not found`);
  return rows[0];
}

function show(o) {
  const pad = (n) => String(n).padStart(3, '0');
  const lines = o.order_items
    .map((i) => `      ${i.quantity}x ${i.menu_label} [${i.station}] ${i.status}`)
    .join('\n');
  console.log(`  #${pad(o.order_number)}  table ${o.table_number}  ${o.status.toUpperCase()}\n${lines}`);
}

const item = (id, label, station, quantity = 1) => ({ menu_item_id: id, menu_label: label, quantity, station });
const MENU = {
  chicken: item('grill_chicken', 'Grilled Chicken', 'grill'),
  salmon: item('grill_salmon', 'Pan-Seared Salmon', 'grill'),
  burger: item('grill_burger', 'Beef Burger', 'grill', 2),
  pasta: item('grill_pasta', 'Herb Charred Pasta', 'grill'),
  fries: item('fryer_fries', 'French Fries', 'fryer', 2),
  rings: item('fryer_onion_rings', 'Onion Rings', 'fryer'),
  croquettes: item('fryer_croquettes', 'Potato Croquettes', 'fryer'),
  calamari: item('fryer_calamari', 'Crispy Calamari', 'fryer'),
  cake: item('pastry_choco_cake', 'Chocolate Cake', 'pastry'),
  cheesecake: item('pastry_cheesecake', 'New York Cheesecake', 'pastry', 2),
  tart: item('pastry_apple_tart', 'Warm Apple Tart', 'pastry'),
};

async function createOrder(controller, table, items) {
  const order = must(
    await controller.rpc('create_order', { p_table_number: table, p_items: items, p_request_id: crypto.randomUUID() }),
    'create_order',
  );
  return findOrder(controller, order.order_number);
}

async function acceptStation(kitchen, order, station) {
  if (!order.order_items.some((i) => i.station === station)) return;
  must(await kitchen.rpc('accept_station_order', { p_order_id: order.id, p_station: station }), 'accept');
}

async function readyStation(kitchen, order, station) {
  const lines = order.order_items.filter((i) => i.station === station);
  if (!lines.length) return;
  await acceptStation(kitchen, order, station);
  for (const line of lines) must(await kitchen.rpc('mark_item_ready', { p_item_id: line.id }), 'mark_item_ready');
}

const STATIONS = ['grill', 'fryer', 'pastry'];

const [cmd, a, b] = process.argv.slice(2);
try {
  if (cmd === 'create' || cmd === 'create-grill') {
    const controller = await as('controller');
    const items =
      cmd === 'create'
        ? [
            { menu_item_id: 'grill_chicken', menu_label: 'Grilled Chicken', quantity: 1, station: 'grill' },
            { menu_item_id: 'fryer_fries', menu_label: 'French Fries', quantity: 2, station: 'fryer' },
            { menu_item_id: 'pastry_choco_cake', menu_label: 'Chocolate Cake', quantity: 1, station: 'pastry' },
          ]
        : [{ menu_item_id: 'grill_burger', menu_label: 'Beef Burger', quantity: 2, station: 'grill' }];
    const order = must(
      await controller.rpc('create_order', {
        p_table_number: Number(a ?? 12),
        p_items: items,
        p_request_id: crypto.randomUUID(),
      }),
      'create_order',
    );
    console.log('Created:');
    show(await findOrder(controller, order.order_number));
  } else if (cmd === 'ready') {
    if (!a || !b) throw new Error('Usage: ready <order#> <grill|fryer|pastry|all>');
    const kitchen = await as('kitchen');
    const order = await findOrder(kitchen, a);
    const stations = b === 'all' ? ['grill', 'fryer', 'pastry'] : [b];
    for (const station of stations) {
      const lines = order.order_items.filter((i) => i.station === station);
      if (!lines.length) {
        console.log(`  ${station}: not required`);
        continue;
      }
      must(await kitchen.rpc('accept_station_order', { p_order_id: order.id, p_station: station }), 'accept');
      for (const line of lines) must(await kitchen.rpc('mark_item_ready', { p_item_id: line.id }), 'mark_item_ready');
      console.log(`  ${station}: accepted and marked ready`);
    }
    show(await findOrder(kitchen, a));
  } else if (cmd === 'accept') {
    if (!a || !b) throw new Error('Usage: accept <order#> <grill|fryer|pastry|all>');
    const kitchen = await as('kitchen');
    const order = await findOrder(kitchen, a);
    for (const station of b === 'all' ? STATIONS : [b]) await acceptStation(kitchen, order, station);
    show(await findOrder(kitchen, a));
  } else if (cmd === 'ack' || cmd === 'pickup') {
    if (!a) throw new Error(`Usage: ${cmd} <order#>`);
    const waiter = await as('waiter');
    const order = await findOrder(waiter, a);
    const fn = cmd === 'ack' ? 'acknowledge_order' : 'mark_order_picked_up';
    must(await waiter.rpc(fn, { p_order_id: order.id }), fn);
    show(await findOrder(waiter, a));
  } else if (cmd === 'fill') {
    // One order per state, created through the same RPCs the apps use.
    const controller = await as('controller');
    const kitchen = await as('kitchen');
    const waiter = await as('waiter');
    const step = async (label, table, items, advance) => {
      const order = await createOrder(controller, table, items);
      if (advance) await advance(order);
      console.log(`
${label}`);
      show(await findOrder(controller, order.order_number));
    };

    // Ready orders first, so they are the oldest and pass the acknowledgment timeout soonest.
    await step('READY (oldest, goes overdue first)', 4, [MENU.salmon, MENU.rings, MENU.tart], async (o) => {
      for (const s of STATIONS) await readyStation(kitchen, o, s);
    });
    await step('READY (grill only)', 6, [MENU.burger], (o) => readyStation(kitchen, o, 'grill'));
    await step('ACKNOWLEDGED (waiter on the way)', 8, [MENU.chicken, MENU.fries], async (o) => {
      for (const s of STATIONS) await readyStation(kitchen, o, s);
      must(await waiter.rpc('acknowledge_order', { p_order_id: o.id }), 'acknowledge_order');
    });
    await step('PICKED UP (served)', 10, [MENU.pasta, MENU.cake], async (o) => {
      for (const s of STATIONS) await readyStation(kitchen, o, s);
      must(await waiter.rpc('acknowledge_order', { p_order_id: o.id }), 'acknowledge_order');
      must(await waiter.rpc('mark_order_picked_up', { p_order_id: o.id }), 'mark_order_picked_up');
    });
    await step('CANCELED', 11, [MENU.calamari, MENU.cheesecake], async (o) => {
      must(await controller.rpc('cancel_order', { p_order_id: o.id }), 'cancel_order');
    });
    await step('PREPARING (all stations Pending)', 3, [MENU.chicken, MENU.croquettes, MENU.cheesecake]);
    await step('PREPARING (Grill Ready, Fryer Preparing, Pastry Pending)', 5, [MENU.salmon, MENU.fries, MENU.tart], async (o) => {
      await readyStation(kitchen, o, 'grill');
      await acceptStation(kitchen, o, 'fryer');
    });
    await step('PREPARING (Fryer + Pastry only; Grill Not Required)', 7, [MENU.calamari, MENU.cake], async (o) => {
      await acceptStation(kitchen, o, 'fryer');
      await readyStation(kitchen, o, 'pastry');
    });
  } else if (cmd === 'cancel') {
    const controller = await as('controller');
    const order = await findOrder(controller, a);
    must(await controller.rpc('cancel_order', { p_order_id: order.id }), 'cancel_order');
    show(await findOrder(controller, a));
  } else if (cmd === 'status') {
    const c = await as('controller');
    if (a) show(await findOrder(c, a));
    else {
      const rows = must(
        await c
          .from('orders')
          .select('*, order_items(*)')
          .in('status', ['preparing', 'ready', 'acknowledged'])
          .order('order_number'),
        'status',
      );
      if (!rows.length) console.log('  No active orders.');
      rows.forEach(show);
    }
  } else {
    console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(0, 9).join('\n'));
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exit(1);
}
