# Contributing to URLForge

Use Node.js 20.19 or newer. Run `npm ci`, `npm run dev`, and `npm test`. Use `npm run build` to check the production bundle.

Start with [the mode selector](src/url-codec.js) to see which encoders compete. The [dense codec](src/dense-codec.js) implements the primary model used by Fast and the additional models available to Automatic. The [fragment encoder](src/compact-fragment.js) defines how those results fit into a link.

## Review a change

- For codec changes, round-trip URLs with Unicode, percent escapes, repeated query keys, and fragments. Test with and without **Ask before opening**. Preserve everything after the first `#`, including any further `#` symbols. Check old links and malformed inputs against the [dense](test/dense.test.js) and [compact fragment](test/compact-fragment.test.js) fixtures.
- Run `npm run benchmark:suffix -- --base 'https://uf.do#'` before and after the change to reproduce the [README benchmark](README.md#reproduce-the-repository-benchmark). Report complete copied lengths and exact round trips. For timing comparisons, use the same inputs and separate the first run from runs with the models loaded.
- For UI or privacy changes, run `npm run test:web` and check the encode, copy, QR, and decode paths affected by your change. Use public sample URLs in test data.

Include the mode, a minimal example URL, and whether existing short links remain readable.

For a large comparison, run `npm run benchmark:public -- BASELINE_CHECKOUT URL_LIST [URL_LIST ...]`. Each list contains one public URL per line. The command takes a deterministic sample of up to 60,000 URLs from one list or 30,000 per list when given several. It requires at least 50,000 distinct HTTP(S) URLs after filtering. The benchmark measures complete short links, checks exact round trips, and opens the baseline links with the new decoder. The [Ada URL datasets](https://github.com/ada-url/url-various-datasets/tree/96a6fdd1e36a98904025ed5d1efd5ac9375bc18c) include top-site and Wikipedia URL lists.
