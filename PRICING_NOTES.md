# Pricing upgrade

## Design
`product_price_history` (business, product, price_paise, effective_at, created_by, reason) is filled by a trigger on `products`, so every price change is logged. `set_product_price()` is the manager-only update. `save_delivery()` reads the price at confirmation and stores it in `delivery_items.rate_paise`; `priced_at` marks it locked. A customer plan overrides the price only when `custom_price` is true.

## Apply (staging first)
1. Back up the database.
2. Run this BEFORE going live. These plan prices differ from the product price and will stop applying:

       select c.name, p.name as product, pl.price_paise/100.0 as plan_price, p.price_paise/100.0 as product_price
       from customer_product_plans pl join customers c on c.id = pl.customer_id join products p on p.id = pl.product_id
       where pl.active and pl.price_paise <> p.price_paise order by c.name;

3. Run 006 (only if not yet applied), then 007, then deploy the frontend. Reload the app on every phone.
4. For each genuinely negotiated price from step 2, deactivate the plan and add it again with "Special price for this customer" filled in. Do this before that customer's next delivery.

## Manual test
1. Note a product's price; confirm one delivery.
2. Stock > Product prices > Update price. Check history shows time, name and reason.
3. Confirm a delivery that was pending before the change: it must charge the new price.
4. Edit the first delivery's quantity: it must keep the old price.
5. Preview the monthly bill and check both rates appear.
6. Log in as a worker: there must be no Update price button.

## Limits
- Prices take effect immediately; future-dated prices cannot be scheduled.
- A past date confirmed today is charged today's price.
- Delivered > Skip > Delivered is priced afresh (both steps are in the audit trail).
- History before 007 is unknown; the first entry is the price at migration time.
- The Stock screen loads the latest 1,000 price changes.
- The new screens have not been tried in a browser.
