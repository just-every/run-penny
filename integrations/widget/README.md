# Penny feedback widget

A dependency-free JavaScript launcher and TypeScript definitions for a Penny installation.

Pack from the Penny checkout with `npm pack ./integrations/widget` and install the resulting tarball in your host product. For a browser without a bundler, serve `widget.js` and `widget.css` next to each other and import `mountPennyWidget` from the JS file.

See the [portal guide](https://github.com/just-every/run-penny/blob/main/docs/PORTAL.md#in-app-feedback-launcher) for the embed snippet, signed identity, branding and CSP.
