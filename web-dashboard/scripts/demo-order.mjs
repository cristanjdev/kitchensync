// Rehearsal helper: plays the controller and kitchen roles from a terminal, so one phone
// (waiter + watch) and the web dashboard can be tested without extra devices.
//
//   npm run demo -- create [table]            create a 4-station order with a dairy allergy (default table 12)
//   npm run demo -- create-grill [table]      create a Grill-only order (2x Beef Burger)
//   npm run demo -- ready <order#> <station>  mark the station Ready to Serve (grill|fryer|pastry|bar|all)
//   npm run demo -- status [order#]           show active orders, or one order
//   npm run demo -- cancel <order#>           cancel an order
//   npm run demo -- accept <order#> <station> set the station to Preparing without marking it ready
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
    .map((i) => `      ${i.quantity}x ${i.menu_label} [${i.station}] ${i.status}  P${Number(i.unit_price) * i.quantity}`)
    .join('\n');
  const allergy = [...(o.allergens ?? []), o.allergy_notes].filter(Boolean).join(', ');
  console.log(
    `  #${pad(o.order_number)}  table ${o.table_number}  ${o.status.toUpperCase()}  total P${o.total_amount}` +
      (allergy ? `  ALLERGY: ${allergy}` : '') +
      `\n${lines}`,
  );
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
  tea: item('bar_iced_tea', 'House Iced Tea', 'bar', 2),
  lemonade: item('bar_lemonade', 'Fresh Lemonade', 'bar'),
  coffee: item('bar_coffee', 'Brewed Coffee', 'bar'),
  shake: item('bar_mango_shake', 'Mango Shake', 'bar'),
  soda: item('bar_soft_drink', 'Soft Drink', 'bar', 2),
};

async function createOrder(controller, table, items, allergens = [], allergyNotes = null) {
  const order = must(
    await controller.rpc('create_order', {
      p_table_number: table,
      p_items: items,
      p_request_id: crypto.randomUUID(),
      p_allergens: allergens,
      p_allergy_notes: allergyNotes,
    }),
    'create_order',
  );
  return findOrder(controller, order.order_number);
}

// Same call as the kitchen's Pending / Preparing / Ready to Serve buttons.
async function setStation(kitchen, order, station, status) {
  if (!order.order_items.some((i) => i.station === station)) return false;
  must(
    await kitchen.rpc('set_station_status', { p_order_id: order.id, p_station: station, p_status: status }),
    'set_station_status',
  );
  return true;
}
const acceptStation = (kitchen, order, station) => setStation(kitchen, order, station, 'preparing');
const readyStation = (kitchen, order, station) => setStation(kitchen, order, station, 'ready');

const STATIONS = ['grill', 'fryer', 'pastry', 'bar'];

const [cmd, a, b] = process.argv.slice(2);
try {
  if (cmd === 'create' || cmd === 'create-grill') {
    const controller = await as('controller');
    const order =
      cmd === 'create'
        ? await createOrder(controller, Number(a ?? 12), [MENU.chicken, MENU.fries, MENU.cake, MENU.tea], ['dairy'], 'No butter on the chicken')
        : await createOrder(controller, Number(a ?? 12), [MENU.burger]);
    console.log('Created:');
    show(order);
  } else if (cmd === 'ready') {
    if (!a || !b) throw new Error('Usage: ready <order#> <grill|fryer|pastry|bar|all>');
    const kitchen = await as('kitchen');
    const order = await findOrder(kitchen, a);
    for (const station of b === 'all' ? STATIONS : [b]) {
      const done = await readyStation(kitchen, order, station);
      console.log(`  ${station}: ${done ? 'Ready to Serve' : 'not required'}`);
    }
    show(await findOrder(kitchen, a));
  } else if (cmd === 'accept') {
    if (!a || !b) throw new Error('Usage: accept <order#> <grill|fryer|pastry|bar|all>');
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
    const step = async (label, table, items, advance, allergens = [], notes = null) => {
      const order = await createOrder(controller, table, items, allergens, notes);
      if (advance) await advance(order);
      console.log(`
${label}`);
      show(await findOrder(controller, order.order_number));
    };

    // Ready orders first, so they are the oldest and pass the acknowledgment timeout soonest.
    await step('READY (oldest, goes overdue first)', 4, [MENU.salmon, MENU.rings, MENU.tart, MENU.lemonade], async (o) => {
      for (const s of STATIONS) await readyStation(kitchen, o, s);
    }, ['shellfish']);
    await step('READY (grill only)', 6, [MENU.burger], (o) => readyStation(kitchen, o, 'grill'));
    await step('ACKNOWLEDGED (waiter on the way)', 8, [MENU.chicken, MENU.fries, MENU.soda], async (o) => {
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
    await step('PREPARING (all stations Pending, peanut + gluten allergy)', 3, [MENU.chicken, MENU.croquettes, MENU.cheesecake, MENU.shake], undefined, ['peanuts', 'gluten'], 'Severe peanut allergy - use clean utensils');
    await step('PREPARING (Grill Ready, Fryer Preparing, Pastry Pending, Bar Ready)', 5, [MENU.salmon, MENU.fries, MENU.tart, MENU.coffee], async (o) => {
      await readyStation(kitchen, o, 'grill');
      await acceptStation(kitchen, o, 'fryer');
      await readyStation(kitchen, o, 'bar');
    });
    await step('PREPARING (Fryer + Pastry only; Grill Not Required)', 7, [MENU.calamari, MENU.cake], async (o) => {
      await acceptStation(kitchen, o, 'fryer');
      await readyStation(kitchen, o, 'pastry');
    }, ['eggs'], 'Vegetarian');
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
    console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(0, 12).join('\n'));
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exit(1);
}
