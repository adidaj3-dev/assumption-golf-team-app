# The fundraiser page

A public page at `/give/22`, and the coach's private books behind it in the app under
**Coach tools > Fundraiser**. The app never takes money: every donate button leads to Assumption's
own giving page.

## Before it goes live

The **Go live** button stays off until the first four are done. Until then only the preview link
(Fundraiser > Page > Copy preview link) opens the page.

1. Paste Assumption's official giving link.
2. Set the deadline.
3. Clear the sample numbers.
4. Tick **Athletics has approved this page**, once they have approved:
   - use of the Assumption name, seal and logos
   - what each sponsor level gets
   - the giving link, and how gifts are credited to a player
   - the players' photos, bios and videos
5. Replace the coach's photo, and add one for anyone marked **Needs a photo**.

## Everyday jobs

| To | Go to |
|---|---|
| Update a player's total | **Gifts > Record a gift**, from Advancement's report |
| Track a birdie pledge | **Pledges > Add a pledge**. What is owed follows the birdies |
| Mark a pledge paid | Open it and tick **Paid**. That adds it to the money raised, so don't also record it as a gift |
| Enter birdies | **Birdies**, one tournament at a time. Saving a tournament again replaces its numbers |
| Add a video | Upload it to YouTube as Unlisted, then **People > the player > Video link** |
| Change a photo, bio, goal or the order | **People** |
| Take someone off the page | **People > the player > Hide from the page**. Their gifts still count for the team |
| Change the fundraiser's name, the line under it, mottos, giving link, deadline or wording | **Page** |

## How the numbers work

- **Raised** is money received: gifts plus paid pledges. It is one running total for both teams, with no
  team target anywhere. Only players have a goal.
- **Pledged so far** is birdies times the amount pledged, up to any cap. Eagles count double. It is
  never added to raised until it is paid.
- Donor names, contacts and single amounts are never sent to the public page
  (`backend/tests/test_fundraiser.py` checks this).

## Setting it up, or starting another one

Run `backend/migrations/2026-12-29_fundraiser.sql` in Supabase. Each fundraiser is one row in
`campaigns` with its own people, gifts and pledges, so a clinic, auction or apparel sale is a new
row at `/give/<its slug>`. Turn the birdie section off for the ones that don't need it. A future import
from Advancement can write to `donations` with its own `source` and `external_id`, which stops a gift
from counting twice. The words and picture shown when a link is texted are in `frontend/give.html`
and don't follow a name change made in the app.
