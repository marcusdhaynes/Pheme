# Somniel Login in Pheme

Pheme previously had no login. Somniel Login is additive: news reading is
never gated, and Pheme works exactly as before signed out or if the
canonical modules cannot load (the dialog then shows a message and a link
to the Somniel account portal).

The login UI and identity logic are not copied into this repo. The inline
adapter in `index.html` loads the canonical hosted modules at runtime,
always latest (`?load=Date.now()`, no version pinning), so Somniel Login
changes propagate automatically:

- `https://marcusdhaynes.github.io/Somniel/somniel-login/v1/panel.mjs`
- `https://marcusdhaynes.github.io/Somniel/somniel-login/v1/identity.mjs`
- `https://marcusdhaynes.github.io/Somniel/somniel-login/v1/account-manager.mjs`

Entry point: "Sign in" in the header bar (becomes `@username` when signed
in), opening a dialog with the canonical panel
(`mountSomnielLogin(root, {appName: 'your Pheme workspace', compact: true,
inlineAccount: true})`). Google and Telegram are the working providers;
the panel grays out the rest. Session key: `pheme.somniel.session.v1`
(shared Somniel session when "Keep me signed in on this device." is
checked). Sign-out is in the canonical account view.

OAuth uses the portal relay pattern: PKCE verifier + nonce stored locally,
navigate to `https://marcusdhaynes.github.io/Somniel/somniel-login/account/`
with `#pheme_oauth=1&origin=...&nonce=...&provider=...&challenge=...`; the
portal relay (`pheme_oauth` in the Somniel repo's `app-oauth-relays.mjs`,
origin `https://marcusdhaynes.github.io`, path `/Pheme/`) returns
`?pheme_oauth=<nonce>&code=...`, exchanged via `identity.exchangeCode` on
boot. The adapter is inline in `index.html` because the Pages deploy
copies an explicit file list.
