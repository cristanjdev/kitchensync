# KitchenSync 360

Android presentation prototype with a central controller dashboard, four preset stations (`Grill`, `Fryer`, `Pastry`, `Bar`), Supabase cloud synchronization, and Wear OS watch notification acknowledgment.

Development budget: PHP 3,500. Devices and internet are client-provided.

## Project Documents & Deliverables

- [Web dashboard (monitor-size, deploys to Vercel)](web-dashboard/README.md): an addition beyond the original plan, which excluded a web frontend. Agree its scope with the client.
- [Implementation plan](docs/implementation-plan.md)
- [Setup, Cloud Ownership & Wear OS Guide](docs/setup-and-cloud-guide.md)
- [Live Presentation Script & Walkthrough](docs/presentation-script.md)
- [Supabase Schema, RLS & Atomic RPC Migration](supabase/migrations/20261116000000_kitchensync360_schema.sql)
- [Revisions migration: prices, Bar station, allergies, wait times, inventory, reservations, sales](supabase/migrations/20261208000000_revisions.sql)
- [Watch codes migration: waiter sign-in with a 6-digit code](supabase/migrations/20261214000000_watch_codes.sql)
- [Waiter accounts migration: add waiters by name, no email; choose a waiter or Any Waiter per order](supabase/migrations/20261214120000_waiter_accounts.sql)
- [Supabase Demo Accounts & Seed Data](supabase/seed.sql)
- [Original manuscript](references/manuscript%20pitching%2001.docx)
- [Product illustration](references/product-overview.png)
- [Workflow illustration](references/workflow-reference.png)

## Verification status

See [acceptance status](docs/acceptance-status.md) for checks passed and outstanding cloud/device verification. Run the schema migration, then `supabase/upgrade-order-safety.sql`, then (for a fresh project) `supabase/seed.sql`, then `supabase/migrations/20261208000000_revisions.sql`, then `supabase/migrations/20261214000000_watch_codes.sql`, then `supabase/migrations/20261214120000_waiter_accounts.sql`. Optionally run `supabase/demo-sales-history.sql` for about 45 days of sample sales; remove it with `delete from public.orders where request_items @> '{"demo_history": true}';`. Each screen header shows whether the app is on Supabase Cloud or the single-device demo engine.

## Preset Demo Accounts

| Role | Email | Password | Mode |
| :--- | :--- | :--- | :--- |
| **Controller** | `controller@kitchensync360.com` | *(demo password)* | Central Dashboard |
| **Kitchen** | `kitchen@kitchensync360.com` | *(demo password)* | Grill, Fryer, Pastry, and Bar Stations |
| **Waiter** | `waiter@kitchensync360.com` | *(demo password)* | Waiter Queue & Wear OS Watch Bridge |

## Client Revisions (December 2026)

- **Prices** on every food and drink (₱), set from the database; order totals on every card.
- **Bar Station** for beverages.
- **Allergies** recorded when taking an order (nine common allergens plus free text) and shown as a red **ALLERGY ALERT** on kitchen, controller and waiter screens.
- **Kitchen status buttons**: Pending, Preparing, Ready to Serve per station, on the phone and on the web Station Display (one monitor per station). When every station is Ready to Serve, the order turns Ready and the waiter is notified.
- **Waiting-time tracker**: estimated ready time, plus time spent Pending, Preparing and Waiting to Serve.
- **Inventory**: ingredients and recipes; each order deducts stock, cancellations before cooking return it, and out-of-stock items cannot be ordered. Low stock shows as a badge on the web dashboard's Inventory tab (Controller).
- **Web dashboard only (Controller)**: Reservations, Sales (daily/weekly/monthly revenue and transactions, items sold with best and least sellers), Inventory (restock and counts) and Menu & Prices.

## Waiter Alerts With the App Closed (v1.2.0, watches from v1.3.0)

While a waiter is signed in, a background service keeps the live order connection open, so ready-order alerts still arrive with the app closed or the screen off. It shows an ongoing **Order Alerts On** notification, which changes to **Not Receiving Alerts** if the session expires, and it stops when the waiter signs out. From v1.3.0 it also runs on watches. A watch lets its screen sleep as usual, relies on live updates, and checks the server every 15 seconds instead of every 3 while the app is off screen, to save battery.

- Allow notifications for KitchenSync 360 when asked.
- On phones with strict battery savers (Xiaomi, Huawei, Oppo, Vivo, some Samsung settings), set the app's battery use to **Unrestricted** or **No restrictions**, or the phone may still close it.
- Force-stopping the app or restarting the phone ends alerts until the app is opened again.

## Waiters and Watch Sign-In Codes (v1.3.0)

The Controller manages waiters on the web dashboard's **Watch Codes** page. A waiter is just a name and a 6-digit code, with no email or password: **+ Add Waiter** asks only for the name and shows the new code straight away. Codes stay hidden on the page until **Show** is clicked.

Waiters sign in on the watch by typing their code on a number pad; it signs in by itself after the sixth digit.

- **Rename** changes a waiter's name and keeps the code. **New Code** replaces the code immediately and signs that waiter out; the watch asks for the new code within the hour.
- **Remove** stops the waiter's code and their watch at once. Orders still waiting for them go to the other waiters, and past orders keep their name.
- Each waiter still has a Supabase Auth account behind the scenes, with a hidden sign-in email under the reserved `.invalid` domain (no mail is ever sent) and a random password nobody knows. The code is checked in the database (`watch_sign_in`, callable before sign-in): a right code returns that hidden email and a new random one-time password, which the watch trades for a normal session at once. Nothing secret ships in the app, and no password is stored. A code sign-in also replaces any older password on the account.
- Wrong codes are limited to 8 per 15 minutes per network, 40 per hour and 150 per day overall. Every attempt is logged in `watch_sign_in_attempts` for 30 days.
- Debug builds keep a one-tap **Demo** key on the number pad.

Which waiter gets an order:

- With one waiter, every order goes to them.
- With several, the web dashboard's **New Order** has a **Waiter** choice. **Any Waiter** (the default) alerts every waiter's watch, and the first to accept takes the order. The phone app's New Order always uses Any Waiter when there are several waiters.
- Once there are several waiters, order cards on the web dashboard show whose order it is.

## Building & Installing the APK

```powershell
.\gradlew.bat testDebugUnitTest assembleDebug assembleRelease
```

Signed APKs ready for direct device installation:
- `app/build/outputs/apk/debug/app-debug.apk`
- `app/build/outputs/apk/release/app-release.apk`
