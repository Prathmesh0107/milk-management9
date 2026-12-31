# Milk Manager delivery update

## Lightweight voice trial

This update runs simple text rules in the existing browser app. It adds no speech model, paid API, training job, correction table, or database migration. The browser still handles audio and may use its own online speech service. Existing installations through migration 010 can redeploy the frontend on Render with their current configuration.

### Test on a phone without recording a sale

1. Open Deliveries for today. Pick a pending customer with a single active plan and a known packet size. Choose the language you speak most.
2. Tap **Test mic**. Look for the blue preview. It uses the current delivery list and never creates a missing stop, saves a delivery or adjusts a bill. Repeat the same customer to test phrasing. Ordinary screen refreshes can still read the list.
3. Check the transcript and compare the name, product, quantity and price with what you said. Pause between orders. If the transcript itself is wrong, that helps distinguish a browser recognition problem from an app interpretation problem.
4. Tap **Stop mic**. Check that the totals are unchanged. Start a live session separately with **Start auto-save** only when ready. Live mode records a clear order immediately. A later spoken cancellation cannot reverse an already saved entry. Use Undo or Edit for that.

### Sample test card

Assume a pending plan for two 500 ml packets at ₹41 each. Substitute the full registered name of your own test customer.

| Say | Expected preview |
| --- | --- |
| Mira Patil regular milk delivered | 2 packets, ₹82 |
| मीरा पाटील नेहमीचं दूध दिलं | 2 packets, ₹82 |
| Mira Patil ko do packet doodh de diya | 2 packets, ₹82 |
| मीरा पाटील तीन पाकिटं दिली | 3 packets, ₹123 |
| Mira Patil दीड लिटर दूध दिले | 3 packets, ₹123 |
| Mira Patil two litres | 4 packets, ₹164 |
| Mira Patil दूध दिलं नाही | No delivery |
| Mira Patil दो या तीन पैकेट | No match for an uncertain quantity |

If the browser writes “too packets”, the app understands two packets. “To” stays a preposition. Quantities must include units. An override is the complete quantity for that delivery. Say “three packets” for a total of three. Avoid “one extra”. If a customer has several products, use manual review for the complete order.

For a useful comparison, try 10 different full names with the usual plan and one quantity change each. Include similar names, street noise and a few negative commands. Keep track of wrong matches, missed commands and delays. Do not use automatic saving on the route if you observe wrong customer or wrong quantity matches.

## Voice recognition for new registrations

Deploy this source with your existing Render settings. If your database already has migrations 001 through 010, no SQL change is required. The registration and voice screens use the selected business. You do not need to enter nicknames or train a list of names.

1. In Customers, enter the full name and a daily plan starting today. For example, register Dnyaneshwar Jadhav with two packets of a product you have in stock.
2. In Deliveries, start auto-save. Say “ज्ञानेश्वर जाधव दिले” for two packets or “Dnyaneshwar Jadhav तीन पॅकेट” for three today. Check the name, quantity and price in the receipt. If you try the second command after the first has already saved, it should report the duplicate. Use Edit for a correction.
3. If you registered the name without a plan, add a product and daily quantity in Customers. When a customer has an active plan but no stop for today, a clear matching full name with an order can create just their pending stop. Voice checks the actual record again before saving. An interrupted or rejected order may leave a pending stop. Check it before retrying.
4. If a customer is inactive or paused, check whether they should actually receive milk before changing their status. If an old plan points to a disabled product, select a suitable active product in that customer's plan and verify the packet size and rate. The update does not replace products, change regular quantities, or reactivate customers.
5. The browser may return several readings of the same phrase. The app requests up to four. It checks full names against the current business, including completed and unscheduled customers. Conflicting matches require another attempt or manual review. Speech quality and alternative availability depend on your phone.

## Voice recovery update

For an installation through migration 010, deploy this source with your current Render settings. Keep your Supabase environment variables and refresh the phone after deployment. There is no new migration. The optional query in `supabase/voice_diagnostics.sql` only reads data. Run it in the Supabase SQL editor if a customer is still missing or has no usable product. It lists customer names, so keep the results private.

1. Check today’s date in Deliveries. Choose the language you speak most and tap **Start auto-save**.
2. For a customer with one active product and a daily quantity of two packets, “अनिता मोरे डिलिव्हरी” uses both packets. At ₹41 each, the receipt should show ₹82. Adapt the name to your route. A repeated command or a delivery already marked by hand should show the customer name and no new save. **Last saved delivery** and its undo button always refer to the named receipt.
3. With a 500 ml packet plan, “आशा वाघमारे दोन लिटर दूध दिले” saves four packets for this stop only. An exact packet conversion is required. The app can handle “देऊन” in place of “दूध” between a quantity and a delivery action. Verify the actual packet volume, especially records showing 498 ml.
4. Try a new full name, then a split command. A clear retry can replace an unfinished phrase. If the browser sends only a partial transcript or low-confidence speech, repeat the full order. A final, moderate-confidence result can use an unambiguous full registered name for a regular delivery without overrides.
5. A temporary speech-service interruption triggers a limited restart. If permission was denied, allow the microphone before restarting. If the save outcome is unknown, check the delivery list before retrying. Known price or billing rejections show their reason and clear queued orders. Repeat those orders after checking the list.

### When a name is visible but the order fails

Manual and voice delivery use the same unfiltered stops for the selected business and date. Voice refreshes the list once on a missing customer or unavailable default. For a registered customer without a stop, check the date, pause status and plan. A clear hands-free command can prepare a missing stop with an active plan. Use Generate list to prepare the full route.

Pending orders use the regular or special plan in effect on that date. If there is no effective plan, the existing planned lines on the stop are used. A single active product can be used even if another scheduled product is disabled. With only inactive products, select the intended active packet plan first. Never assume which brand or quantity should replace an old loose-milk plan. With multiple active products, review all items manually or give an explicit single-product order if that is the entire delivery.

## Delivery actions

Say the full registered name followed by an action. Milk, दूध, दुध, मिल्क, dudh and doodh are optional. Try “Nitin Jagtap milk delivered”, “रिया राणा दूध दिलं” or “Kiran Shinde 3 packets delivery done”. Without a quantity you need one scheduled product on a pending delivery. A spoken quantity applies to this delivery only.

If the entire registered name is one word, you can use that word. For a longer name, saying just “Chauhan deliver” can suggest “Smita Chauhan delivered”. Verify the name and repeat the full command. A suggestion does not save anything. Check the green receipt after each order. Recognition of actual speech depends on your browser and device.

### Examples from 99 tested action endings

deliver · delivered · delivery · deliver done · delivery done · delivery complete

delivery completed · delivery successful · delivery is done · delivery is complete · has been delivered · was delivered

is delivered · डिलिव्हरी · डिलिवरी · डिलिव्हर · डिलिवर · डेलीवरी

डिलिव्हर्ड · डिलिवर्ड · डिलिवर झाले · डिलिव्हरी झाली · डिलिव्हरी दिली · डिलिव्हर केले

डिलिव्हरी पूर्ण · डिलीवरी हो गई · दिले आहे · दिलंय · दिलेले आहे · दिया है

दे दिया है · दिलं · दिले · दिला · दिली · दिया

दे दिया · दिया गया · दिया गया है · पोहोचवलं · पोहोचवले · dila

dile · dila ahe · dilay · de diya · diya · de diya hai

Common close spellings of deliver, delivered and delivery are also accepted. Use “milk done” or “milk given” instead of “done” alone. Pending, negative and cancelled instructions should never mark a delivery. Test in a demo account before using on a route.

## Voice retries

This frontend update uses the same database as DynamicNames. If migration 010 is installed, deploy only the updated app. No Render settings change.

“Anita Mora delivery” can save Anita More’s usual delivery when the match is clear. The final word can be deliver, delivered, delivery, common misspellings such as delivred, or डिलिव्हरी. An order with a quantity can use the same ending.

If you see a suggested repeat, nothing has been saved for that phrase. Say the full corrected command if it is right or move on to another customer. For example, if the mic heard “Pasha Waghmare two litres in the world” and you meant Asha Waghmare, say “Asha Waghmare 2 litres”. The suggestion uses the one scheduled product. If you intend a different product include the brand. The app does not assume Amit More and Anita More are the same person. Check the green receipt for the actual saved name, quantity and amount.

## Full-name matching

The matcher uses registered names from the current business. There is no list of example names to maintain. It refreshes when Deliveries opens, regains focus or refreshes in the background (normally every 30 seconds while visible). A customer can be recognized without being scheduled, but only an eligible pending stop can be saved.

For example, register Riya Rana with a daily plan, open Deliveries and try “Ria Rana delivered” or “रिया राणा तीन पॅकेट”. If Rina Rana is also registered, “Ria Rana” may be too close to both. Check the suggestions and use Voice entry to select the correct person.

Use the name on the customer record. A small spelling error such as “Yogseh Raut” can still match “Yogesh Raut”. The matcher compares corresponding words in English and Devanagari, including adjacent swaps. It does not use first-name shortcuts. It checks completed stops too. Duplicates and close ties require manual selection. If the correct person is missing from the list, even a unique close match can be wrong. Check the saved name and use Undo last & stop if needed.

## Daily plans and voice commands

1. Back up the database. Check the migration status in README.md. After 009, run `supabase/migrations/010_route_plans.sql` in the Supabase SQL Editor before deploying this frontend. If 010 is already installed, skip this step. This frontend ignores the older voice alias column. Existing records stay intact.
2. Deploy the source on Render using the same settings as before. Refresh the phone. No new API keys are needed.
3. In Products choose Hutatma Cow, Hutatma Buffalo, Gokul or Varna. Enter real prices and verify packet sizes. 500 ml is only a starting value. Check the existing 498 ml Gokul entry before using litres. Existing brand records remain available and older products can be inspected under Other and demo products. Review existing plans for archived brands and switch them manually. No old prices or plans are silently reassigned.
4. In Customers choose Add, enter the full name such as Yogesh Raut, select Gokul, and set two packets per day. Save once. A plan starting today creates a pending stop immediately. Use Generate list for future delivery dates or to prepare the full route after separately adding plans. Pending defaults refresh from the plans effective on the selected date. Changes to the plan do not rewrite saved deliveries.
5. Start auto-save once. Say “Yogesh Raut delivered” or “योगेश राऊत दिलं” for the usual quantity. Say “Yogesh Raut three packets” or “योगेश राऊत तीन पॅकेट” to deliver three today. At ₹41 per packet, two cost ₹82 and three cost ₹123. The next day still defaults to two. Use one command per stop and wait for the receipt. Use Edit for any correction. Shortcuts require one planned product and a unique name on the list. Use manual entry for multiple items.
6. The browser decides which words it hears and when it finalizes them. Test the microphone with demo records first. The app waits about 0.35 seconds after a final delivered command, 0.48 seconds after a branded order and 1.05 seconds after a quantity for a possible trailing brand. Speak the brand without pausing if switching products.

## Buffalo milk voice commands

Try “Yogesh Raut 2 litre mashi ch dudh”, “Yogesh Raut 2 litre bufflow milk” or “योगेश राऊत दोन लिटर म्हशीचं दूध”. Use an active product with Buffalo in the category or name. If you have several matching products, say the brand too. 

## Voice spelling update

Test with demo records before deployment. The microphone transcript may still show the original spelling. Check the saved customer and amount. Use Undo last & stop if the match is wrong.

- “शितल सावंत दोन लिटर दूध काऊ” matches Sheetal Sawant or Shital Savant and a cow product. Make sure the product name or category identifies cow milk. If multiple products match, the app uses the single planned product only when it is among the matches.
- “Yogesh Rawat 2 litre milk” can match Yogesh Raut. The app treats Raut and Rawat as alternatives for any full name with the same preceding words. Both people can be real customers. If both appear on today’s list, choose manually. If one is missing from the list, verify the saved name carefully.
- Saying just milk or दूध after a quantity waits up to 1.05 seconds for a brand. It uses the one product planned for today with the spoken quantity. With no single active scheduled product, include a brand. A quantity with a unit and customer name can also use the plan.

## Mixed-language speech update

Apply 010 before deploying this release.

Select your main speaking language. Try “Yogesh Raut ko do litre Hutatma ka doodh de do” or “योगेश Raut ला 2 litre हुतात्मा milk द्या”. The app accepts mixed text, while the browser uses one primary recognition language. The text preview can change as you speak. A short automatic microphone restart preserves finalized words. Incomplete commands get up to 2.7 seconds between final fragments. Unconfirmed words are previewed only. Wait for the saved count or error before starting another customer. If the words look wrong, change the microphone language and try again. If they look correct, check the displayed reason and today’s pending list.

## Upgrading from older versions

This release builds on the 008 locking version. If 008 is already installed, apply 009 followed by 010.

## Install

1. Back up your Supabase database and test in staging. In the SQL Editor run the read-only check below.
2. If `has_008` is true and both 009 columns are false, run `supabase/migrations/009_delivery_corrections.sql` once. If all are true, skip the migration. If 008 is missing, check the README for the order of earlier scripts. If only part of 009 appears, check the existing schema before making changes.
3. Apply 010 and copy the updated source into the application repository. Keep your own environment settings. Deploy the frontend after the database upgrade. Render uses Node 22.22.2, `npm ci --include=dev && npm run build`, and the publish directory `dist`. Existing Supabase settings stay the same. No extra API key is needed.
4. Reload the app on each phone and try a demo delivery over HTTPS.

```sql
select to_regprocedure('public.save_delivery_locked(uuid,integer,text,jsonb,text)') is not null as has_008,
       to_regprocedure('public.correct_delivery(uuid,integer,uuid,integer,jsonb,text)') is not null as has_009_function,
       exists(select from information_schema.columns
              where table_schema='public' and table_name='delivery_items'
              and column_name='packet_ml_at_delivery') as has_009_size;
```

009 adds a packet volume snapshot and a correction function. The script runs in one transaction. It initializes existing delivered packets from the product size available at upgrade time. If historical packaging changed, pre-upgrade litres may be estimates. Prices, delivered quantities, payments and saved bills are left intact. Products without a recorded packet size still contribute packet counts and sales value. Set accurate sizes in Products before upgrading if possible. New packet sizes are captured on confirmation. For a different pack size, use a separate product to keep existing records clear.

## Hands-free auto-save

On a supported browser over HTTPS, open Deliveries for today, generate the delivery list if needed, select the speech language and tap **Start auto-save** once. Allow microphone access. Keep the page open and visible. Say one order at a time and pause after the brand. For example, say “Prathmesh Sapkal 2 liter milk Hutatma”. With a 500 ml Hutatma packet at ₹41, the saved delivery is four packets for ₹164. The next customer can speak as soon as the previous utterance is complete. Check the saved count and latest amount.

This mode saves a single product as the full actual delivery for that customer. It does not add the other planned products. For multiple items use **Voice entry** and review the complete order. The existing negotiated rate, if applicable, overrides the product price. WhatsApp stays manual.

The app checks the full registered name on the day's list. It accepts common Marathi and English spellings across scripts. Try “योगेश राऊत दोन लिटर मिल्क हुतात्मा” with Yogesh Raut pending and Hutatma 500 ml available. This should give four packets. If the customer's stored name includes a middle name, include it when speaking. Spelling variations may still need review. The app distinguishes missing customers from duplicate names. This includes completed stops when checking ambiguity. An eligible pending stop and one matching active product with an exact quantity conversion are required. If two names are too close, use Voice entry and check the address. No approval tap is needed. A plausible transcription can still be wrong. Check the last saved line and use **Undo last & stop** if needed. Earlier entries can be corrected using Edit, Undo or Move on the delivery card.

**Stop mic** ends listening and discards queued speech. A save already submitted may finish. Backgrounding the page stops listening. The app attempts to restart recognition when the browser ends a session, but the browser may require another tap. Audio handling depends on the browser's speech service. If auto-save is unavailable, use Voice entry or manual controls. Test with demo records on the actual phones before using it on a route.

## Voice entry with review

Open **Deliveries** and select the date. Use **Generate list** if required. Choose **Voice entry**, select the language, then tap **Speak**. Use one name, one quantity with a unit and one product per command. Examples for an eligible pending customer include the following.

- “Prathmesh Sapkal 2 litres cow milk”
- “अमित पाटील दोन पॅकेट म्हशीचे दूध”
- “अमित पाटिल दो पैकेट भैंस का दूध”

Check the text and correct it if needed. Similar spellings and matching first names need a manual choice. Select the brand and size if several products match. If two litres can be supplied as either four 500 ml packets or two 1 L packets, the app asks which product to use. It never rounds a quantity to fit a packet.

Tap **Review delivery**, check the date, address, product, quantity and price, then tap **Confirm delivered**. Review replaces the planned quantities with the spoken item. Add any other products in the review form before confirming. Voice entry only fills pending deliveries. It cannot overwrite an existing delivery.

The browser supplies recognition and may send speech to its own service. This build sends no audio to Supabase and stores no transcript. The app uses no paid speech or language-model API. Recognition, language support and connectivity depend on the phone and browser. Type the command or use ordinary delivery controls if voice is unavailable.

## Correct mistakes

| Situation | Action | Effect |
| --- | --- | --- |
| Wrong number of packets or litres | Edit, change the quantity and save | The existing line keeps its saved price. |
| Wrong product | Edit, remove the wrong item, add the correct product and save | Newly confirmed items use the applicable price. Stock follows actual quantities. |
| Wrong customer in the app | Move to another customer, select a pending customer on the same date, check the new total and confirm | The destination uses its own applicable rate at correction time. The original stop becomes Pending. Product quantities and delivery time move together. Stock is counted once. |
| Accidental delivery or skip | Undo, then Return to pending | Removes the delivered quantities and their sales value. The planned quantities remain available. |
| Correct recipient already has a delivery | Check both records and correct the exact quantities manually | A move cannot overwrite or merge an existing delivery. |
| Customer physically received milk by mistake | Verify whether it was returned or kept before correcting the app | Undo only when stock should be restored. Record any discarded milk using the stock wastage field. |

Moves and undos check both record versions, business, worker assignment, demo batch and billing locks where applicable. An active monthly bill blocks a change. Resolve it through the existing billing procedure before correcting the record. Directly linked, unreversed payments block an undo or move. Customer-level payments stay on the original account. Verify any collection separately. Corrections retain an audit history. An old WhatsApp message may already have been sent and cannot be recalled by the app. The corrected message waits for manual sending.

## Read today's totals

Home shows today in India time. Deliveries shows the selected day even while filtering the customer list. The litre total includes loose milk and the known volume of delivered packets. The packet count is shown alongside it. Expand **By product** for the breakdown. Unknown packet sizes are flagged.

The sales value uses actual quantities at each saved rate, rounded per line, in rupees. It is separate from payments collected, procurement expense and fixed subscription fees. Owners and admins see the daily sales amount. Workers see quantities. Pending, skipped, absent, paused and unvisited records contribute zero.

## Verification and phone check

The release was checked with a local production build, Node logic tests, Vitest component tests, PostgreSQL 17 with the local Supabase auth shim, and mobile-width Chromium checks with simulated speech and API responses. No hosted database was changed.

Before using real customer data, test microphone permission, denial, cancellation, local names and repeated voice entries on the actual Android Chrome and iPhone Safari devices. Try a duplicate name and two sizes of the same product. Confirm that cancelling makes no entry. Save one delivery, edit its quantity, move it and undo it. Check stock, delivery totals and the monthly estimate after each step.
