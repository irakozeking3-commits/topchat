# How TopChat counts ad views (what advertisers pay for)
- Price = (target views / 1000) x rate (USD, admin-editable) x USD→RWF rate (admin-editable), rounded up to whole RWF. Shown before you submit; paid only after admin approval.
- **Image ad valid view**: at least 50% visible for 1 second (reported by the browser with a server-signed, single-use token), once per person per 24 hours.
- **Video ad valid view**: 3 seconds actually played while at least 50% visible. Starts and completions are reported separately and not billed.
- **Not billed**: the advertiser's own views, repeats within 24h, accounts younger than 5 minutes, bot-like user agents, events reported faster than physically possible, rate-limited bursts, more than 100 billable views per IP hash per campaign per day (admin setting `ad_ip_daily_cap`).
- Every event (valid or not, with reason) is stored in `ad_events` for audit. Clicks: one per user per hour.
- Ending a paid campaign early creates a refund record for the undelivered share; the owner sends it manually to the advertiser's mobile-money number and marks it processed in Admin → Marketplace.
- Limits: location/interest targeting is not implemented (TopChat does not collect locations).
