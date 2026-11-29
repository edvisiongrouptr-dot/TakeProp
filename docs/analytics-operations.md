# TakeProp Analytics V1

The administrator report lives at `/admin/analytics`. Supabase is the reporting source for consented browser events, registrations, and order milestones. Vercel Analytics, GA4 and Clarity are optional separate products. The dashboard does not use their visit totals. Keep session replay off unless its privacy requirements and consent have been addressed. This feature adds no paid subscription; Vercel invocations and Supabase storage and compute use the existing plans.

## Metrics

- Visits count measured browser sessions with a page view in the selected period. Unique visitors count measured browser identifiers. A session expires after 30 minutes of inactivity.
- Live visitors had a measured event within the previous five minutes. The dashboard refreshes that count every 30 seconds. Active time is an estimate based on visible-page activity and is deduplicated in 30-second session buckets.
- Traffic source uses the landing UTM source or referrer. Campaign values use short, non-identifying labels. Never put emails, wallets, names or other identifiers in campaign URLs.
- Conversion links a consented, signed-in checkout to an order marked paid by the backend. Sales without an eligible tracked checkout still appear in revenue and purchase totals. A checkout may create an order later or never create one. Unpaid orders count payment submissions at least 24 hours old without a recorded payment.
- Purchases and gross sales use the paid timestamp. Refunds use the refunded timestamp and order amount. The order model records full refunds. Currency totals stay separate. Dates and period boundaries use Asia/Tashkent.
- Reporting starts when consented visits are recorded. It does not infer prior traffic from orders or registrations.
- Authenticated staff are excluded. For designated test accounts, authorized database operators can add their account UUIDs to `private.analytics_excluded_accounts`. Use isolated Preview for synthetic traffic.
- Both identifiers and raw events are used only for first-party reporting. The daily worker prunes events older than 400 days. Country comes from Vercel’s country code. IP addresses are not written to analytics events. The distributed limiter uses a keyed digest.

## Deployment

1. Apply the Analytics migration and run the database contract checks in disposable PostgreSQL. The SQL in `scripts/verify-analytics.sql` uses fixtures and must run against a disposable schema.
2. Set `SUPABASE_ANALYTICS_KEY` as a sensitive Vercel server variable using a dedicated Supabase secret key. If legacy JWT API keys are in use, the service-role key is supported. Keep this key out of Git, browser bundles and client variables. Add a random `ANALYTICS_RATE_SECRET` if rate-limit key rotation needs to be independent from the database credential.
3. Set `ANALYTICS_ENABLED=true` for Production after the migration. Preview does not collect traffic. For an end-to-end Preview report, supply the server credential and public settings for an isolated database with the application schema and migration.
4. Use the existing Vercel `CRON_SECRET` for the daily worker. It runs at 05:15 Asia/Tashkent (00:15 UTC). Set sensitive `ANALYTICS_TELEGRAM_BOT_TOKEN` and `ANALYTICS_TELEGRAM_CHAT_ID` in Vercel, then set `ANALYTICS_TELEGRAM_SALES_SINCE` to the UTC activation timestamp. Give the bot permission to post in the designated chat. Messages contain aggregate daily counts and the purchased package, with no customer or payment details.
5. For prompt sale notifications, create the Vault secret `takeprop_analytics_cron_secret` through the Supabase dashboard with the Vercel `CRON_SECRET` value. Run this SQL after verifying the worker in Production. The daily job provides a fallback. If Telegram accepts a message and the process fails before recording delivery, a retry can send the message again.

```sql
select cron.schedule('takeprop-analytics-sales', '*/5 * * * *', $job$
  select net.http_get(
    url := 'https://takeprop.trade/api/cron/analytics?mode=sales',
    headers := jsonb_build_object('Authorization', 'Bearer ' || decrypted_secret)
  )
  from vault.decrypted_secrets
  where name = 'takeprop_analytics_cron_secret';
$job$);
```

Check Production from a consented non-staff browser. Confirm the ingestion response and then a corresponding page view in the administrator report. Check an opted-out browser for absence of analytics calls. Verify Telegram delivery to the configured chat and check usage on the Vercel and Supabase dashboards after real traffic is present.

## Rollback

Redeploy with `ANALYTICS_ENABLED=false` to stop collection and worker calls. For an immediate full release rollback, reassign the Production domain to the previously verified Vercel deployment. Unschedule the optional sales job with `select cron.unschedule('takeprop-analytics-sales');`. The migration adds analytics tables and functions without modifying payment, challenge, or trading workflows. Keep the analytics tables to retain reporting history if the feature is restored.
