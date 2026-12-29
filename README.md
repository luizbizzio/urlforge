<div align="center">
  <h1>URLForge</h1>
  <p><strong>Shorten URLs locally in your browser.</strong></p>
  <p>Long links, less space. Every compressed link carries its own destination.<br />No account, no database and no server-side URL lookup.</p>
  <a href="https://uf.do/"><strong>Visit uf.do</strong></a> · <a href="https://chromewebstore.google.com/detail/urlforge/ngjghcoldjcaakiiplbeihchaejcahhl">Chrome extension</a> · <a href="https://addons.mozilla.org/firefox/addon/urlforge/">Firefox extension</a> · <a href="https://uf.do/privacy">Privacy</a> · <a href="https://github.com/luizbizzio/urlforge/issues">Feedback</a>
  <br /><br />
  <a href="LICENSE"><img src="https://img.shields.io/github/license/luizbizzio/urlforge?style=flat-square" alt="License" /></a>
  <img src="https://img.shields.io/badge/processing-local-2ea44f?style=flat-square" alt="Local processing" />
  <img src="https://img.shields.io/badge/compression-lossless-blue?style=flat-square" alt="Lossless compression" />
  <img src="https://img.shields.io/badge/account-not_required-lightgrey?style=flat-square" alt="No account required" />
</div>
  <br /><br />

  <a href="https://uf.do/"><img src="assets/urlforge-cover.png" alt="URLForge website preview" width="100%" /></a>

**Using URLForge** · [Quick start](#the-shortest-way-to-shorten-a-link) · [Browser extension](#browser-extension) · [Choose a mode](#choose-a-mode) · [Privacy](#what-about-privacy) · [Run locally](#run-locally)

**Inside the codec** · [Architecture](#how-compression-works) · [Output alphabets](#output-alphabets) · [Candidate selection](#candidate-selection) · [Base32768](#how-unicode-mode-works) · [Decoding](#decoding-a-link)

**Benchmarks** · [Modes and ha.mr](#benchmarks) · [Unseen domains](#unicode-compared-with-standard) · [Reproduce the benchmark](#reproduce-the-repository-benchmark) · [Standalone ha.mr](#automatic-compared-with-standalone-hamr)

## The shortest way to shorten a link

You are reading an article, looking at a product or sharing a GitHub repository. You want to send the link to someone, but the address is a little too long.

Instead of opening a new tab, copying the address and finding a URL shortener, simply add **`uf.do/`** in front of the full URL in your address bar and press Enter.

```text
https://example.com/articles/technology?source=newsletter
```

becomes:

```text
uf.do/https://example.com/articles/technology?source=newsletter
```

The result page opens with the link ready to copy. Change **Mode** to recompress it immediately. The shortcut and home page remember your last mode and **Ask before opening** setting when local storage is available.

Prefer the usual way? Open [uf.do](https://uf.do/), paste your URL and select **Compress link**.

> [!TIP]
> For sensitive URLs, use the form on the home page. The address bar shortcut sends the original address up to its fragment as part of the request to the hosting provider. The form keeps the original URL inside your browser during compression.

## Browser extension

The URLForge extension shortens the page you are on without sending its address anywhere. Get it from the [Chrome Web Store](https://chromewebstore.google.com/detail/urlforge/ngjghcoldjcaakiiplbeihchaejcahhl) or [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/urlforge/).

- **Keyboard:** press `Alt+U` (`Command+Shift+U` on macOS) to copy a short link to the current page. The icon shows a check mark when it is ready to paste.
- **Toolbar:** select the icon to see the link, change the mode or create a QR code. Turn off **Start with the current page** to open an empty field and paste any address.
- **Context menu:** right-click a link or a page to copy its short link directly.

It uses the same codec and QR generator as the site, offers the same two modes, and keeps its own preferences. It has no access to page contents and can read the current address only when you open it or use its menu.

## More than a shorter link

| Feature | What you can do |
| :--- | :--- |
| **Compress** | Turn a full HTTP or HTTPS URL into a compact, shareable link. |
| **Choose** | Choose Standard or Unicode. The home page and shortcut share your preference. |
| **Compare** | Select **Compare** to see the link, length and compression time of both modes and ha.mr for the same URL. |
| **Share** | Copy the link or open it directly. |
| **Preview** | Let the recipient inspect the full destination before opening it. |
| **Create QR codes** | Download an SVG or a 512 or 1024 px PNG, generated locally. |

There is no signup and no list of saved destinations to manage.

## Choose a mode

Take this 65-character URL from the [test suite](test/compact-fragment.test.js).

```text
https://example.com/articles/550e8400-e29b-41d4-a716-446655440000
```

Both modes restore the same destination. The table includes ha.mr for comparison, as the **Compare** button does after you compress a link. Each link below starts with the same 14 characters, so every character saved comes from the payload.

| Mode | How it works | Payload | Full link | Saved |
| :--- | :--- | ---: | ---: | ---: |
| **Standard** (default) | Compares Forge, ha.mr and hybrid candidates and chooses the shortest eligible ASCII result. | 30 | 44 | 32.3% |
| **Unicode** | Repacks the Standard payload in Base32768. | 13 | **27** | **58.5%** |
| ha.mr, for comparison | Uses ha.mr with URLForge’s alphabet and compact wrappers. | 43 | 57 | 12.3% |

```text
URLForge Standard  https://uf.do#U_NxVYUTMm~:I{fYNP7m(5zZ75O[D$
URLForge Unicode   https://uf.do#騣岑嵡琉畇諥譟䅑坚輙𠱺走宗
ha.mr              https://uf.do#W+3ZPb@DTbe79357jQ.,NAF/HG.bvLZ0bEln/xb;gdJ
```

Use **Standard** for everyday sharing. Choose **Unicode** when the receiving app preserves Unicode. Some apps expand the symbols into percent escapes. The [worked example](#how-unicode-mode-works) shows why the 27-character link can become 135 characters in a browser.

Copy everything after the first `#`, including punctuation and any additional `#` symbols. If a chat app cuts off part of the link, try a labeled hyperlink or QR code.

[Compare both modes and ha.mr across 20,914 URLs](#benchmarks)

### What does Compression time measure?

The timer measures how long the encoder runs on your device, including the final Base32768 conversion in Unicode mode. When you open the home page, the browser prepares the models and warms up the encoder with sample URLs during idle time. With data saving on, this waits until you focus the URL field. If you click **Compress link** right away, the timer includes any setup the encoder still needs. Downloading the codec and generating a QR code happen outside the timer.

A single run can vary by a few milliseconds. **Compare** runs the codecs up to five times and shows the median, so its times can differ from the first one. Unicode shows the Standard time plus the Base32768 conversion. **Ask before opening** reuses the compressed data and keeps the original time.

### Let people see where they are going

Enable **Ask before opening** to display the full destination and its hostname before a visitor continues. URLForge remembers this option in your browser when local storage is available. Changing this option reuses the compressed data when the destination and mode stay the same.

| Link shape | Opening behavior |
| :--- | :--- |
| `https://uf.do#PAYLOAD` | Decode and open the destination automatically. |
| `https://uf.do#:PAYLOAD` | Show the destination and wait for confirmation. |

The extra `:` changes how the link opens, not the address it contains. It is a preview, not a website safety check.

### From link to QR code

The QR code contains the exact compressed URL. It is generated inside your browser using [uqr](https://github.com/unjs/uqr), without uploading the link to a QR service. Save an SVG for printing or a PNG for everyday sharing. QR generation is available for links up to 2,000 characters, subject to the QR code’s byte capacity. Unicode characters use several bytes each.

---

## Where did the missing characters go?

A traditional URL shortener can make almost any address look like `short.example/abc123`. But there is a trick: `abc123` does not contain the original URL. It points to a record stored on a server.

Imagine a locker. You receive a small key, but the object itself remains in the locker. Lose the locker and the key becomes useless.

URLForge asks a different question: **what if the link could carry the object instead of the key?**

```mermaid
flowchart TD
    subgraph T[Traditional shortener]
        T1[Original URL] --> T2[Save destination in database]
        T2 --> T3[Give user a short ID]
        T3 --> T4[Look up ID when opened]
        T4 --> T5[Destination]
    end
    subgraph F[URLForge]
        F1[Original URL] --> F2[Compress in browser]
        F2 --> F3[Share link containing compressed data]
        F3 --> F4[Decode in browser]
        F4 --> F5[Destination]
    end
```

The information travels after the `#`, in the URL **fragment**. Browsers do not send that fragment in the HTTP request to the hosting server. When the static site loads, JavaScript reads it, reconstructs the address and opens it locally.

| | Traditional shortener | URLForge |
| :--- | :--- | :--- |
| What travels in the link? | A lookup ID | The compressed destination |
| Where is the destination stored? | Usually a database | Inside the link |
| How is it recovered? | Server lookup | Local decoding |
| How long is the result? | Often a fixed-size ID | Depends on the input |
| Expiration | Depends on the service | No built-in expiration |

The trade-off is important: URLForge cannot make every URL as short as a database ID. It must carry enough information to recover the destination. Links also still need a working host and a compatible decoder.

### A small problem with a big consequence

Imagine an alphabet with just two symbols: `0` and `1`. With three symbols in a row, you can describe eight different possibilities. With two, you can describe only four. There is no way to fit all eight into those four slots without losing something.

```text
3 bits: 000 001 010 011 100 101 110 111    (8 possibilities)
2 bits:  00  01  10  11                    (4 possibilities)
```

That is the fundamental limit of lossless compression. If some inputs get shorter, others must stay longer or grow. The real question is not whether every address can be compressed, but whether **real URLs contain enough predictable structure** to make compression worthwhile.

Look at two examples from the tests:

| Test URL | Original | Complete short link | Savings |
| :--- | ---: | ---: | ---: |
| Article with a UUID | 65 | 44 | 32.3% |
| GitHub repository | 38 | 32 | 15.8% |

```text
Article     Original  ██████████████████████████  65
            Short     ██████████████████          44

Repository  Original  ███████████████             38
            Short     █████████████               32
```

Each bar is proportional to the character count, with rounded block lengths. These are two test examples, not average benchmark results. Long repetitive URLs and structured IDs often provide opportunities; short addresses and random tokens may not. Sometimes the result is longer. URLForge shows that too.

### What about privacy?

Compression, decompression and QR generation run locally. The address bar shortcut includes the original address up to its fragment in the request to the hosting provider.

Compression is **not encryption**. Anyone who has a compressed link can recover its destination. The site accepts complete HTTP and HTTPS addresses, rejects embedded usernames and passwords, and limits input to 8,192 UTF-8 bytes. See the [privacy page](https://uf.do/privacy).

---

## How compression works

Consider a URL with an explicit port, a zero-padded identifier and a fragment.

```text
https://example.com:8443/products/item?id=00001234&lang=en#details
```

The default selector compares reversible representations of the browser-serialized URL. Some work best for predictable text, others for structured fields. This diagram follows both modes through the selector.

```mermaid
flowchart TD
    A[Parse and validate URL] --> B[Browser-serialized destination]
    B --> C[Forge binary planner]
    B --> D[ha.mr codec]
    B --> E[Fixed and adaptive suffix models]
    B --> F[Identifier and Unicode packing]
    C --> G[Compare eligible payloads]
    D --> G
    E --> G
    F --> G
    G --> H[Try compact wrappers]
    H --> I[Try whole-URL, indexed and structured query encodings]
    I --> L[Try dense models and eligible packed headers]
    L --> J[Select ASCII payload]
    J -->|Standard| K[Add uf.do prefix and optional preview marker]
    J -->|Unicode| U[Repack in Base32768]
    U --> K
```

### 1. URL serialization

Before compressing anything, the engine uses the browser's WHATWG `URL` API to parse and serialize the address. For example, `https://example.com` becomes `https://example.com/`. Browser serialization can also normalize hostnames and default ports.

This serialized `href` is the target that new links aim to restore exactly. The input is not a list of optional ingredients: parameters, duplicate keys, query order, fragments, leading zeros, lowercase percent escapes and even an empty `?` or `#` can matter.

Removing a tracking parameter could make a URL shorter, but it would change the destination string. URLForge is a compressor, not a URL cleaner.

### 2. Dictionary matches

Consider `https://`. It appears in millions of addresses. Why spend seven or eight text characters describing a protocol when a single binary flag can distinguish HTTP from HTTPS?

The Forge core takes this idea further. Its binary stream contains a version header, protocol flag, a sequence of tokens and an end marker. A token is a short instruction the decoder understands.

Imagine a tiny dictionary:

```text
0 → www.
1 → .com
2 → /products/
3 → utm_source=
```

If both sides have this dictionary, sending a reference to entry `2` can replace ten characters with a small instruction. The actual Forge dictionary contains common URL pieces, and its wire tags are more detailed than this example.

Forge can also represent common hosts or domain labels by indexes, encode ports numerically, and recognize certain short URLs, YouTube watch URLs and Google Maps coordinate patterns. These special formats are narrow alternatives: they only apply to matching inputs.

There are typed tokens for decimal values, UUIDs, hexadecimal text, timestamps and suitable binary values. A number token can retain its digit count, so `00001234` does not turn into `1234` on the way back.

### 3. Shorter codes for frequent symbols

A dictionary is useful, but it cannot contain every word or URL. The next trick is to give frequently used symbols shorter binary codes.

Imagine an alphabet with four letters that appear at different rates:

| Symbol | Illustrative probability | Possible Huffman code |
| :---: | ---: | :---: |
| A | 50% | `0` |
| B | 25% | `10` |
| C | 12.5% | `110` |
| D | 12.5% | `111` |

A fixed-length code needs two bits per letter. The example Huffman code uses 1.75 bits per letter on average. Because no code is the beginning of another, the decoder can read the stream without needing separators.

Forge uses a fixed byte-frequency table for its Huffman tokens. But what if the most common symbol becomes even more predictable, with a probability of 90%? Huffman still needs at least one bit for that symbol. Information theory says its ideal cost is only about 0.15 bits.

That is where **arithmetic coding** comes in. Instead of assigning each letter its own fixed code, it repeatedly narrows an interval according to the probability of the next symbol. The final binary value represents the whole sequence. The decoder repeats the same process with the same probability model.

The ideal cost of a symbol with probability `p` is `-log₂(p)` bits:

| Probability | Ideal information cost |
| ---: | ---: |
| 90% | 0.15 bits |
| 50% | 1 bit |
| 25% | 2 bits |
| 12.5% | 3 bits |
| 6.25% | 4 bits |

These numbers describe a theoretical limit, not a measured compression ratio. Real streams also need framing, finite-precision arithmetic and a way to end.

### 4. Backreferences for repeated text

Consider a query with repeated names:

```text
?category=books&category=music&category=games
```

After the first `category=`, the decoder already has those bytes in its output. A later occurrence can be described as a reference: go back a certain distance and copy a certain number of bytes.

```text
category=books & category=music
                 ^^^^^^^^^
                 copy from earlier output
```

This is the idea behind **LZ-style backreferences**. It does not require a predefined dictionary; it builds on data already present in the stream.

Forge's literal planner compares raw UTF-8 blocks, Huffman codes, arithmetic blocks and LZ references using dynamic programming. It accounts for the cost of token tags and lengths, not just the bytes saved. If a compressed block costs more than the raw bytes, the raw representation can win.

<details>
<summary><strong>Inside the Forge core: binary layouts and versioning</strong></summary>

The main combined planner tries multiple layouts of the same address:

| Format | What changes |
| :--- | :--- |
| V5 | Hostname, path, query and fragment encoded as local segments. |
| V6 | Global raw-body encoding, allowing references across component boundaries. |
| V6 query block | An additional representation that considers the query as one literal block. |
| V7 | Adds eligible direct binary tokens and further hostname structure. |
| Exact V7 | Encodes the serialized URL body in one stream, with timestamp tokens disabled. |
| V8 | Experimental context-arithmetic tokens, not enabled by the public combined selector. |

The combined planner compares final encoded character counts and uses bit length to break its internal ties. Intermediate writers can be shared across layouts. The binary decoder recognizes internal versions 1 through 8. The outer legacy meta-v7 format is a different versioning layer from these internal formats.

Source: [`codec.js`](src/codec.js), [`meta-codec.js`](src/meta-codec.js).

</details>

### 5. How URLForge uses ha.mr

URLForge includes the [ha.mr codec by p2r3](https://github.com/p2r3/ha.mr). The bundled copy exposes a helper that reads the bit length of the top-level domain code. The underlying ha.mr compressor and decompressor are unchanged.

ha.mr recognizes protocol flags, `www.`, index-page suffixes and numeric ports. It uses Huffman-coded dictionaries for common domains and domain endings, then selects suitable character sets or Huffman coding for the remaining segments. URLForge uses its shared 65-character alphabet when calling this codec.

Some URLs fit ha.mr particularly well. Others suit Forge better. The public selector accepts eligible ha.mr outputs only when they restore the intended serialized destination exactly. The **Compare** panel marks URLs that ha.mr cannot preserve exactly instead of silently changing them.

There is another opportunity: what if we use ha.mr for the part it handles well, and Forge for the rest?

### 6. Separate models for prefixes and suffixes

Look at the difference between the origin and the rest of a URL:

```text
https://example.com/ | articles/technology?source=newsletter
        head         |                 tail
```

The origin has a limited structure: protocol, hostname and sometimes a port. The tail can contain almost anything. Forge can encode the origin using ha.mr and compress the tail with its own statistical model. A suitable first directory can also move into the head when that produces a better candidate.

#### Can you guess the next character?

If you see `?utm_`, you might expect an `s`, `m` or `c` to follow. If you see `https`, a `:` is a good guess. A compressor can use the same idea: a better prediction means a lower information cost.

Forge's fixed suffix model uses up to three previous characters to predict the next symbol. It combines frequency counts from a public URL dataset, shorter contexts and character classes, such as digits or lowercase letters. Unusual symbols still receive a nonzero probability.

The model is frozen inside the application. No training service is contacted when you compress a link. Encoder and decoder share exactly the same model, so neither needs to send the model along with every URL.

#### What if the URL teaches the codec as it goes?

Return to our query:

```text
?category=books&category=music&category=games&category=films
```

The first time `category` appears, the fixed model provides a prediction. The second time, the adaptive model has already seen the word. By the fourth occurrence, it has even more evidence that the same pattern may appear again.

```mermaid
flowchart LR
    A[Predict next symbol] --> B[Encode or decode symbol]
    B --> C[Update local context counts]
    C --> D[Use new counts for next prediction]
    D --> A
```

The adaptive model remembers contexts of up to eight preceding characters. It tracks paths, query names, query values and fragments separately. Longer matching contexts contribute first, and the frozen model fills the remaining probability mass.

There is no need to transmit a learned dictionary: the decoder learns from each recovered symbol in exactly the same order. The adaptive state belongs to this one operation, not to your browsing history. It is statistical compression, not an external AI service.

<details>
<summary><strong>Inside the suffix model: training, probability and framing</strong></summary>

The fixed model uses 94 printable ASCII symbols plus an end-of-stream symbol. Its probability scale is 4,096; the adaptive model uses 16,384. The arithmetic stream has an explicit end symbol and a leading bit that preserves zero bits when converting to radix 65.

The normal suffix candidate accepts eligible tails from 8 to 2,048 characters. The selector considers adaptive encoding for eligible queries and for eligible longer paths or fragments (at least 24 characters). One separator dot identifies the fixed form, and two identify the adaptive form. Identifier templates can have a shorter minimum.

The fixed model is trained ahead of time using the pinned [Ada URL dataset](https://github.com/ada-url/url-dataset). Domain groups are separated for evaluation, and higher-order contexts are pruned by support and frequency to keep the model compact. The frozen counts and update rules are part of the wire format: changing them for an existing format could make old links decode incorrectly.

Source: [`suffix-codec.js`](src/suffix-codec.js), [`suffix-model-v1.js`](src/suffix-model-v1.js), [`query-model.js`](src/query-model.js), [`train-suffix-model.js`](src/train-suffix-model.js).

</details>

### 7. UUIDs and structured identifiers

Consider the identifier in an article URL such as `https://example.com/articles/550e8400-e29b-41d4-a716-446655440000`.

```text
550e8400-e29b-41d4-a716-446655440000
```

It contains 32 hexadecimal digits and four hyphens in known positions. Each hexadecimal digit represents four bits, so the hexadecimal content fits into 128 bits before tags and framing. The hyphens do not need to be described individually if the decoder knows where to put them back.

The same idea works for other identifiers. Forge can split a suffix into a template and fields:

```text
Original: orders/00001234?item=550e8400-e29b-41d4-a716-446655440000

Template: orders/{1}?item={2}
Field 1:  00001234
Field 2:  550e8400-e29b-41d4-a716-446655440000
```

The template is compressed using the fixed suffix model. The fields use separate representations chosen for their structure. During decoding, the fields are inserted back in order. Braces are used here for illustration; the real format has reserved placeholders.

| Field | What the codec can avoid repeating |
| :--- | :--- |
| Decimal digits | The full text spelling of a number, while retaining leading zeros. |
| Hexadecimal digits | Redundant text representation, with supported case preserved. |
| UUIDs | Hyphens at known positions. |
| Percent-escaped bytes | The `%` marker before each byte, when the spelling can be restored. |
| Mixed URL-safe IDs | Extra statistical overhead, by carrying eligible runs verbatim with a tag. |

The identifier codec uses radix-65 integers with type tags and a leading marker to preserve leading zeros. It limits fields to 64 per template and their original lengths to 512 characters. If a field does not fit an exact specialized representation, it can remain in the text.

### 8. Unicode in the original address

The word `東京` looks short, but inside a serialized URL path it becomes:

```text
%E6%9D%B1%E4%BA%AC
```

That is eighteen characters to represent two Unicode characters. The URL needs those escape groups, but the compressed data does not necessarily need to repeat them in that form.

Forge's Unicode candidate looks for suitable escaped runs. When code points share their high bits, it stores that common part once and represents their differences with a smaller number of possible values. It can also represent underscores, hyphens and encoded spaces in suitable runs.

The decoder restores the code points and percent escapes, including the supported uppercase or lowercase spelling. Runs that cannot be represented exactly are left to other candidates. The Unicode format wins only when its total representation, including overhead, is shorter.

Source for both identifier strategies: [`identifier-suffix.js`](src/identifier-suffix.js).

### 9. Exact fallback for unusual URLs

Consider this address from another test:

```text
https://bad_host.example/a?x=%2f#
```

The lowercase `%2f` and empty `#` are easy to overlook. An older normalization step might turn `%2f` into `%2F` or drop an empty delimiter. But the target is the serialized URL, not a guess about whether another spelling is equivalent.

The selector checks legacy core and ha.mr candidates for exact eligibility. When there is no eligible core Forge candidate, it creates an **exact Forge fallback**, encoding the serialized body as one binary stream with timestamp tokens disabled. The resulting frame can still compete with suffix formats and be wrapped in a denser output format.

This is why the system has a fallback: compression should never save a character by changing the destination it promises to restore.

---

## Output alphabets

Everything so far is about reducing the information needed to describe a URL. But there is another problem: browsers and messaging apps share text, not raw binary streams.

Base64url has 64 symbols, meaning each digit can carry six bits. What if we use more symbols? The same information can potentially fit into fewer characters.

| Alphabet | Symbols | Theoretical capacity per digit |
| :--- | ---: | ---: |
| Base64url | 64 | 6.00 bits |
| Safe65 | 65 | 6.02 bits |
| Compact fragment | 76 | 6.25 bits |
| Expanded compact fragment | 79 | 6.30 bits |
| Wide fragment | 87 | 6.44 bits |
| Reverse model with an internal `#` | 88 | 6.46 bits |
| Unicode mode | 32,768 | 15.00 bits |

This is not the actual compression ratio. Format markers and restrictions reduce usable capacity. Even a small improvement matters when the goal is a shorter link.

### Safe65, compact and expanded

The normal data alphabet is Base64url plus `~`. The binary data is treated as a large integer and written in base 65. Dots are reserved for format prefixes and separators; `#` remains the URL fragment delimiter.

The compact format takes the data-and-dot alphabet and adds ten punctuation symbols. It uses **enumerative coding**: order possible underlying strings, give each a number (a rank), and express that number in a denser set of valid strings. This is reversible, including the length and leading digits of the original representation. An extra marker distinguishes the format, and the string ends in a letter or digit.

The expanded format adds three more symbols, `&`, `'` and `:`, bringing the total to 79. It can represent leading Forge dots through format tags instead of literal dots. It avoids certain collisions with confirmation markers, browser text fragments and HTML entities. The compact formats can also reuse a fixed ha.mr v0 version bit as a tag.

These are not new compression algorithms for the destination itself. They are reversible ways to pack an already compressed representation into fewer text characters. The selector only uses them when they save characters.

### How can parentheses carry data?

Some links contain one balanced pair of parentheses. Moving the pair changes the number the decoder reads. For example, `(AB)C`, `A(B)C` and `AB()C` represent different numbers.

The [paired format](src/paired-frame.js) keeps the final character alphanumeric. With 30 digits before that last character, there are 496 ways to place the pair. Those positions can carry almost nine bits. Keep both parentheses when sharing the link.

### Can a single symbol describe an entire header?

Many links are HTTPS, have no custom port and end in a familiar top-level domain. Some ha.mr v0 header bits are therefore predictable. Forge can remove matching bits and represent them with a final marker, while preserving the `www` flag. The special format only applies when its other header conditions match, including no index suffix.

| Destination domain ending | Final payload marker |
| :---: | :---: |
| `.com` | `$` |
| `.org` | `+` |
| `.net` | `/` |
| `.io` | `=` |
| `.gov` | `@` |
| `.edu` | `&` |

When decoding, the marker tells the engine which bits to restore before calling ha.mr. This candidate can also replace an equally short result ending in `_` or `~`, which some automatic link formatting systems can drop.

### How the dense models pack more into a link

The [dense codec](src/dense-codec.js) estimates character probabilities from up to seven nearby characters. The default selector tries predictions from both directions and keeps a shorter result when one is available. The [model loader](src/dense-model.js) reads fixed tables bundled with the app. No training or network lookup is required when you shorten a URL.

The selector also tries a less concentrated version of the reverse model. It raises the predicted frequencies to the power of 2/3 before rescaling them. That gives unexpected characters more room, which can help with unfamiliar words and mixed identifiers. The encoder checks extra places to split runs, including transitions between letters and digits. Models reading in the same direction share the search for dictionary matches.

The wide alphabet adds parentheses, square brackets, braces, a caret and a vertical bar to the expanded alphabet. A wide frame includes at least one of the last six symbols. The decoder uses the ending to distinguish reverse, forward and packed-header frames. A [two-pair format](src/double-pair.js) offers another spelling for reverse codes.

The additional reverse model uses an 88th symbol. A `#` inside the payload identifies that model. Only the first `#` separates the site address from the fragment. Preserve the entire fragment when copying or parsing the link.

For an eligible ha.mr payload, the selector can omit three predictable bits indicating version zero, no explicit port and no index suffix. The [packed-header decoder](src/compact-fragment.js) restores them before passing the reconstructed payload to ha.mr.
Source: [`output-encoding.js`](src/output-encoding.js), [`compact-fragment.js`](src/compact-fragment.js).

## Candidate selection

A more advanced algorithm is not automatically a better algorithm for every URL. A statistical model may save bits on a long path but add overhead to a tiny one. A typed identifier can beat text compression on a UUID, while ha.mr might do better on a familiar domain.

The public selector in [`url-codec.js`](src/url-codec.js) compares applicable raw candidates including their format markers. It tries compact wrappers on the current winner, the eligible ha.mr candidate and the shortest Forge candidate. Whole-URL and structured query candidates then compete against the best result so far.

<details>
<summary><strong>All active candidate names at a glance</strong></summary>

| Candidate | What it represents |
| :--- | :--- |
| `combinedRetained` | The best main Forge core layout. |
| `ha.mr` | An exact eligible ha.mr representation. |
| `suffixModel` | Head with a fixed statistical tail. |
| `adaptiveQuery` | Head with an adaptive query-containing tail. |
| `adaptivePath` | Adaptive encoding of eligible longer paths or fragments. |
| `directorySuffix` | First directory in the head, fixed model for the rest. |
| `identifierSuffix` | Text template with separately packed identifiers. |
| `unicodeSuffix` | Text template with eligible packed Unicode runs. |
| `exactForge` | Exact binary fallback when no eligible core Forge candidate exists. |
| `compactFragment` | 76-symbol enumerative wrapper. |
| `expandedCompactFragment` | 79-symbol wrapper. |
| `headerCompactFragment` | Specialized ha.mr HTTPS header wrapper. |
| `dense` | Bidirectional context models with wide or two-pair framing. |
| `packedHeader` | Selector-only wrapper for eligible ha.mr data with three implied bits. |
| `urlStream` | Whole-URL arithmetic stream with dictionary entries, back-references, and packed identifiers. |
| `plannedStream` | For URLs up to 512 characters, dynamic programming compares token boundaries and reuses the existing stream format when it saves characters. |
| `fixedUrl` | Fixed statistical model over the hostname and the rest of the serialized URL. |
| `adaptiveUrl` | Whole-URL statistical model that learns from the current URL. |
| `prefixedUrl` | Packs a common HTTPS authority or route as a small index and compresses the remaining text. |
| `indexedRoute` | Encodes a learned route as an index and compresses the rest with a statistical model. |
| `urlDictionary` | Uses a fixed dictionary of recurring words and URL segments. |
| `integerUrl` | Encodes the URL tail from right to left with rANS. The decoder stops when the integer reaches zero. |
| `structuredQuery` | Predicts query keys from the preceding key and chooses a representation for each value. |
| `compactContext` | Predicts each character from up to three characters to its right using a compact table. |
| `combined` | Compares an adaptive mix of character models with an encoding that packs the origin and the rest of the URL into one integer. |

Not every candidate is available for every input or mode. The public selector keeps the earlier candidate on an equal raw length; the compact header rule has the sharing-related exception above. This is a search over the implemented strategies, not proof of a mathematically optimal encoding.

Whole-URL streams can use a dense fragment that needs only a final hyphen and at least one compact punctuation digit. The rank carries the codec and optional route index. Prefix entries contain only common hosts or fixed route text. For Wikipedia titles, the encoder also tries swapping hyphens and underscores in the path so the statistical model can use the spelling it predicts better. The decoder undoes the swap and preserves the query and fragment verbatim.

The reverse integer and structured query codecs try radix 76 and radix 78. A `:` or `&` digit inside the payload identifies radix 78. The encoder filters spellings that can interfere with browser text directives, HTML entities or automatic link recognition. The query codec preserves parameter order, repeated keys, empty fields and the spelling of percent escapes.

</details>

The final length includes `https://uf.do#` (14 characters) and the optional `:`. Browsers restore the root slash when they serialize the address, so the address bar can show one more character than the copied link.

## How Unicode mode works

The [Unicode encoder](src/web/unicode-fragment.js) takes the winning ASCII payload and rewrites it in Base32768. Each of the 32,768 symbols carries 15 bits, compared with about 6.46 bits per digit in the 88-symbol input alphabet. Both alphabets number their digits starting at one, so leading `A` characters survive without a length field. The first Unicode symbol holds the least significant digit.

The prefix and optional `:` stay in ASCII. The [fragment reader](src/web/link-fragment.js) recognizes the Unicode symbols directly or as UTF-8 percent escapes, reverses the conversion, then hands the original payload to the existing decoder. This works independently of the language of the destination URL.

### From 30 ASCII digits to 13 Unicode symbols

The encoder treats the payload as a number written in **bijective base 88**. The first digit, `A`, has value 1. For example, `AA` has rank `1 × 88 + 1 = 89`. That makes it distinct from `A` even though both begin with the first symbol of the alphabet.

```text
rank = 0
for each ASCII character from left to right:
    rank = rank * 88 + index(character) + 1

while rank > 0:
    rank = rank - 1
    emit digit(rank mod 32768)
    rank = floor(rank / 32768)
```

The implementation uses a JavaScript `BigInt`. Since 32,768 equals 2¹⁵, masking the low 15 bits selects a digit and shifting right by 15 advances to the next one. Three contiguous code point ranges supply the alphabet without shipping a 32,768-entry lookup table.

| Digit index | Unicode range | Symbols |
| ---: | :--- | ---: |
| 0–20,991 | U+4E00–U+9FFF | 20,992 |
| 20,992–27,583 | U+3400–U+4DBF | 6,592 |
| 27,584–32,767 | U+20000–U+2143F | 5,184 |

For the [article URL](#choose-a-mode), the rough estimate is `30 × log₂(88) / 15 ≈ 12.92`. The encoder produces 13 symbols. Adding the 14-character prefix gives 27 code points.

| Representation of the complete link | Standard | Unicode |
| :--- | ---: | ---: |
| Copied text, Unicode code points | 44 | **27** |
| JavaScript `String.length`, UTF-16 code units | 44 | 28 |
| UTF-8 bytes | **44** | 54 |
| Serialized `new URL(link).href`, characters | **45** | 135 |

The symbol `𠱺` uses two UTF-16 code units and four UTF-8 bytes. The other twelve symbols each use three UTF-8 bytes. The browser adds a root slash and writes each of those 40 payload bytes as a three-character `%HH` escape. That gives `14 + 1 + 40 × 3 = 135` characters.

The site uses the first row for **Final link** and **Savings**. The [Unicode tests](test/unicode-fragment.test.js) check the same example, the alphabet boundaries and both raw and percent-escaped fragments.

## Decoding a link

The article URL from section 7 uses the forward model. Its 30-character payload produces a 44-character link.

```text
Original:    https://example.com/articles/550e8400-e29b-41d4-a716-446655440000
Payload:     U_NxVYUTMm~:I{fYNP7m(5zZ75O[D$
Final link:  https://uf.do#U_NxVYUTMm~:I{fYNP7m(5zZ75O[D$
```

The wide markers and final dollar sign identify the forward model. The decoder recovers the integer state and uses the matching probability tables to reconstruct the address.

```mermaid
flowchart TD
    A[Read fragment] --> B[Remove optional confirmation marker]
    B --> U{Unicode payload?}
    U -->|Yes| V[Decode UTF-8 escapes and unpack Base32768]
    U -->|No| C{Whole-URL or structured query frame?}
    V --> C
    C -->|Yes| D[Decode the frame and restore its URL components]
    C -->|No| E{Compact wrapper?}
    E -->|Yes| F[Restore underlying frame]
    E -->|No| G[Decode the frame]
    F --> G
    D --> H[Validate destination]
    G --> H
    H --> I{Confirmation requested?}
    I -->|Yes| J[Show full destination]
    I -->|No| K[Open destination]
    J -->|Continue| K
```

For the article example, the forward decoder recovers the complete serialized destination, including the UUID.

<details>
<summary><strong>How the decoder knows which format to use</strong></summary>

The fragment itself carries its framing information. These are schematic shapes, not literal links:

| Shape | Meaning |
| :--- | :--- |
| `BODY` | Legacy ha.mr payload. |
| `.BODY` | Legacy meta-v7 Forge frame. |
| `..BODY` | Exact Forge binary body. |
| `HEAD.TAIL` | Fixed suffix with origin or directory head. |
| `HEAD..TAIL` | Adaptive suffix. |
| `HEAD.SHAPE.FIELD...` | Identifier or Unicode template and fields. |
| Compact punctuation forms | Restore a frame through the compact, expanded or header format. |
| Whole-URL stream frame | Decode the token stream or statistical payload and restore any indexed HTTPS prefix. The dense form contains compact punctuation and ends in `-`. |
| `AA…/` and `AAW…+` | Indexed route and word dictionary frames, respectively. |
| `AA…=` | Structured query frame. |
| `A…=` | Reverse integer frame or an earlier alternate stream. The decoder checks which spelling the frame uses. |
| `A…@` or `A…&` with an interior `:` or `&` | Earlier compact-context or combined encoding, respectively. |
| `…(…)…X` | Paired format. The positions of the parentheses and the remaining digits identify the model and its data. The final `X` is a letter or digit. |
| Internal `#` after the fragment delimiter | Use the reverse model with softened frequencies. |
| Wide frame or two pairs of parentheses | Decode the dense model or unpack an eligible ha.mr header. Check wide markers before interpreting parentheses. |

The confirmation marker is removed before format detection. Old meta-v7 links remain readable, including their legacy normalization behavior. The newer exact frames validate the recovered serialized URL. The public decoder limits payloads to 8,192 characters, with a 65,536-byte decoded URL limit in the Forge core and further limits on token counts, backreferences and suffix fields. Invalid frames and decoding failures produce an error rather than a redirect.

Opening a link requires a decoder that supports its format and model tables. Deploy the decoder and both model files together before sharing links created by this release.

Source: [`url-codec.js`](src/url-codec.js), [`meta-codec.js`](src/meta-codec.js), [`src/web/redirect.js`](src/web/redirect.js).

</details>

## Benchmarks

### Both modes and ha.mr on the same URLs

The table reports mean copied link lengths in Unicode code points. Each measurement includes the 14-character prefix with confirmation off. We compared all three on the same destinations in v1.2.0, where Standard was called URLForge, Unicode was called URLForge Unicode and ha.mr was a selectable mode.

| Sample | URLs | URLForge Standard | URLForge Unicode | ha.mr |
| :--- | ---: | ---: | ---: | ---: |
| Supported by all three | 20,914 | 35.91 | **23.74** | 61.41 |
| Domains absent from model training | 4,144 | 33.50 | **22.71** | 46.60 |

We tested 21,135 public URLs from Hacker News and the Ada URL dataset. The built-in ha.mr codec could not restore 221 destinations exactly, so we excluded them from every column. The second row is a subset whose registered domains were absent from dense model training.

### Unicode compared with Standard

Both modes restored all 21,135 destinations. We counted Unicode code points in the complete copied link, including the 14-character prefix, with confirmation off. We checked the decoded result against the address serialized by the browser.

| Sample | URLs | Standard | Unicode | Reduction |
| :--- | ---: | ---: | ---: | ---: |
| All tested URLs | 21,135 | 36.18 | 23.85 | **34.08%** |
| Domains absent from model training | 4,165 | 33.56 | 22.74 | **32.24%** |

The second row covers 3,855 distinct registered domains. When serialized by the browser with a root slash and percent escapes, the Unicode links averaged 107.88 characters. We verified Unicode redirects both with and without confirmation.

### Reproduce the repository benchmark

The repository includes a separate set of 538 URLs. Run this command after [installing the dependencies](#run-locally).

The [suffix benchmark](src/suffix-benchmark.js) compares each original URL with the complete link generated in Standard mode, including `https://uf.do#`.

```sh
npm run benchmark:suffix -- --base 'https://uf.do#'
```

| Dataset | URLs | Mean original length | Mean URLForge length | Reduction |
| :--- | ---: | ---: | ---: | ---: |
| Generated development | 140 | 88.62 | 59.33 | 33.05% |
| Generated holdout | 180 | 156.24 | 95.39 | 38.95% |
| Generated unseen | 120 | 119.12 | 93.38 | 21.61% |
| [Hacker News sample](test/fixtures/hacker-news-2026-11-23.txt) | 98 | 60.94 | 36.41 | 40.25% |
| **Overall** | **538** | **113.01** | **74.81** | **33.80%** |

The table counts the link as copied. Browser serialization adds the root slash, bringing the overall mean to 75.81 characters. Compared with the original destinations, 486 links became shorter, 8 stayed the same length and 44 became longer. All 538 restored the original browser-serialized URL.

In v1.1.0, the default selector was called Automatic. Compared with [v1.0.1](https://github.com/luizbizzio/urlforge/releases/tag/v1.0.1) on the same 538 URLs, Automatic shortened 484 links and matched the other 54. The total fell from 44,729 to 40,250 characters, a **10.01% reduction**.

### Automatic compared with standalone ha.mr

This v1.1.0 comparison applies to the ASCII selector used by Standard mode today.

In a separate evaluation of 13,052 public URLs from Hacker News and the Ada URL dataset, Automatic restored every destination. The mean copied link length was 36.07 characters. The comparison below includes only the 12,443 URLs that also round-tripped exactly with standalone ha.mr using its original 84-symbol ASCII alphabet. Both prefixes were 14 characters long and confirmation was off.

| Sample | Automatic shorter | Equal length | ha.mr shorter |
| :--- | ---: | ---: | ---: |
| Hacker News | 5,241 | 279 | 0 |
| Ada | 6,814 | 109 | 0 |
| **Total** | **12,055** | **388** | **0** |

Automatic averaged 34.78 characters on this subset, compared with 56.80 for standalone ha.mr. Automatic can reuse ha.mr output, so these results measure the combined selector. The sample informed the packed-header design. In an earlier check of 2,000 synthetic domains before the new reverse model was added, standalone ha.mr produced five shorter links. The public sample and synthetic domains are outside the repository benchmark above.

## Run locally

Use Node.js 20.19 or newer.

```sh
npm ci
npm run dev
```

Run `npm test` to check the code and `npm run build` to generate the static site in `dist/`. For a custom short domain, set `PUBLIC_SHORT_URL_BASE` in `.env` before building. See [the example configuration](.env.example).

## Credits and license

[Contributing](CONTRIBUTING.md) · [Report an issue](https://github.com/luizbizzio/urlforge/issues) · [Security](SECURITY.md) · [Apache 2.0 license](LICENSE)

URLForge includes [ha.mr](https://github.com/p2r3/ha.mr) by p2r3 under its [MIT license](vendor/ha.mr/LICENSE). QR generation uses [uqr](https://github.com/unjs/uqr).
