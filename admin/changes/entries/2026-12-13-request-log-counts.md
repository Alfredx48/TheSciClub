---
title: Faster request counts and fewer repeated log reads
surface: Admin
type: improved
ux: small
---
The admin change log reads six-hour request totals from a private summary. The log copier checks its secret before asking Supabase for logs and starts five minutes before the newest saved request. Very late log entries may be missed.

Apply migrations `20261213150000` and `20261213151000` before deploying `copy-request-logs`. If rolling back, restore the previous Edge Function before removing the lookup.
