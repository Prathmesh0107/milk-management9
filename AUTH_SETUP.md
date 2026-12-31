# Milk Manager email setup

Use DEPLOYMENT.md for the full upgrade through 017. These email steps use the existing public environment variables.

## Deploy

1. Copy your actual public Milk Manager HTTPS address from Render. Use the root address ending in a slash, without the page name or hash, such as `https://your-milk-service.onrender.com/`. Do not use the example literally.
2. In the Supabase project used by this app, open Authentication → URL Configuration. Set Site URL to that root and add the same exact address to Redirect URLs. Keep any other valid app origins that you need. If this project serves several apps, check which should be the default before changing Site URL.
3. Keep email verification enabled. This release expects the standard Supabase browser email links. If you customized the Confirm signup or Reset password templates, check that their action links use `{{ .ConfirmationURL }}`. A bare site link cannot verify an email. Custom token-hash, server-side or PKCE callback templates need different handling.
4. Deploy the extracted project to the existing Render static site using the current Supabase environment settings. Keep the normal build and publish settings in render.yaml.
5. Test with fresh emails after deploying. Never share the email link, password or tokens.

## Phone checks

- Create an account using a test mailbox you control. The confirmation email should open Email verified with the correct address. Tap Continue to Milk Manager to sign in. A new user without a business will see setup.
- Log out, choose Forgot password, and request a link. Open it once and set a new password twice. After Password updated, log in with the new password. Return to app can reopen a pre-existing session. Sign out first if a different user is signed in.
- The recovery form uses an isolated in-memory session. If you refresh the link page before saving, request a fresh email. The app removes credentials from the address bar.
- If you forgot your login email, check More on a signed-in phone or the desktop sidebar. Otherwise check your password manager or original inbox. The app does not expose a public email search.
- An expired or already used link should display an explanation. Return to login and request a new link. If email never arrives, check spam, the project's Auth logs and outgoing mail configuration.

Tested locally using simulated browser email callbacks and Supabase responses. Live email delivery and redirect configuration must be verified in your project.
