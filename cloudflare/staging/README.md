# Staging deployments

A push to the staging branch builds that revision for staging.thesciclub.com. Only the staging branch can use the site-staging GitHub environment. Set the repository variable STAGING_DEPLOY_ENABLED to no to pause future deployments. The environment variable STAGING_READY must also be yes.

The workflow checks that the project differs from both tests and production. The build applies app.patch in the runner only. Until the shared login changes reach this branch, login.patch supplies them. If a patch stops applying, update it against the new source. A failed build leaves the current Worker serving the previous version.

The Worker keeps the approved testers, inbox mapping and mail credentials in Cloudflare secrets. Never commit them. The public welcome page leads to code sign-in. The onboarding link uses /join?onboarding=1 and preprovisioned aliases. The workflow does not migrate databases, copy member data, deploy Supabase functions or change access lists.
