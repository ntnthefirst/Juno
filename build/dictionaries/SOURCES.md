# Spelling dictionaries

The dictionaries the spell checker uses (decision 100), copied into the
session's own folder at startup by `electron/main/spelling.ts` so Chromium
never downloads one.

They are Chromium's Hunspell dictionaries in its binary `.bdic` form, taken
unchanged from `hunspell_dictionaries.zip` on the Electron v41.10.7 release
(github.com/electron/electron/releases/tag/v41.10.7). The zip matched the
SHA-256 in that release's `SHASUMS256.txt`:
`307f488802f311c32ae105ed066bed75219b68a9e1616bc4e94aee4bce66682a`.

| File | Language | SHA-256 |
| --- | --- | --- |
| `nl-NL-3-0.bdic` | Dutch | `43eea1bd8149c1a24f4388ade6a261a981ca2e786e7df12e606295a8024b150e` |
| `en-US-10-1.bdic` | American English | `a075b01d9b015c616511a9e87da77da3d9881621db32f584e4606ddabf1c1100` |

Chromium keeps the word lists, their sources and their licences in
chromium.googlesource.com/chromium/deps/hunspell_dictionaries. The Dutch list
is OpenTaal's and the English one comes from SCOWL.

To change Electron's major version, take the same two files from the new
release's zip, check the zip against its `SHASUMS256.txt`, and update this
table. A file name that changes has to change in `DICTIONARIES` too.
