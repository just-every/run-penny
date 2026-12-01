# Penny feedback prompts

In Penny, open **Feedback settings → Portal embedding** and save the exact HTTPS origin of the host app. Local installations also accept HTTP loopback origins. Copy [index.js](index.js) into the host app's assets. Import it and call `capture` from the product action where the question belongs.

```js
import {createPennyWidget} from '/integrations/penny-widget.js'

const penny = createPennyWidget({origin: 'https://feedback.example.com'})

function onSubscriptionCanceled() {
  penny.capture({moment: 'cancellation'})
}

function onSearchFinished(results) {
  if (results.length === 0) penny.capture({moment: 'failed-search'})
}
```

The supported moments are `cancellation`, `downgrade`, `failed-search` and `feature-flag-exit`. Each has its own question. The widget opens one prompt at a time. Allow the Penny origin in the host's CSP `frame-src` directive. The parent origin is sent as the iframe referrer so Penny can apply the embedding allowlist.

Loading the host module and creating the widget make no requests to Penny. Calling `capture` loads the question. The visitor can close the prompt or send an optional answer of up to 2,000 characters. Penny puts submitted answers in **Feedback → Inbox** as unreviewed evidence, with a source label such as **Widget · Failed search**. Answers are anonymous and private to operators. The widget passes no host page URL, search terms or identity.
