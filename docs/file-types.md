# The hundred file types

The files a small business meets most, roughly in the order it meets them,
and what Juno's preview does with each (decision 95). The family is the one
in `electron/main/services/file-kind.ts`; "Open" means the preview says what
the file is and offers to open it in its app.

When a type moves from one column to another, change it here in the same
commit.

## Shown

| # | Type | Extensions | Shown as | Family |
| --- | --- | --- | --- | --- |
| 1 | PDF | pdf | The PDF viewer | pdf |
| 2 | Word | docx, docm | Word's own layout, or its HTML | word |
| 3 | Older Word, rich text, OpenDocument text | doc, rtf, odt | Word's own layout, or Open | legacy-word |
| 4 | Excel | xlsx, xlsm | Its cells | sheet |
| 5 | CSV | csv | Its cells | csv |
| 6 | TSV | tsv | Its cells | csv |
| 7 | OpenDocument spreadsheet | ods | Its cells | open-sheet |
| 8 | PowerPoint | pptx, pptm, ppt | PowerPoint's own layout, or Open | presentation |
| 9 | PowerPoint show | pps, ppsx | PowerPoint's own layout, or Open | presentation |
| 10 | OpenDocument presentation | odp | PowerPoint's own layout, or Open | presentation |
| 11 | Pages | pages | Its cover and its words | iwork |
| 12 | Numbers | numbers | Its cover and its words | iwork |
| 13 | Keynote | key | Its cover and its words | iwork |
| 14 | JPEG | jpg, jpeg | The picture | image |
| 15 | PNG | png | The picture | image |
| 16 | GIF | gif | The picture | image |
| 17 | WebP | webp | The picture | image |
| 18 | AVIF | avif | The picture | image |
| 19 | Bitmap | bmp | The picture | image |
| 20 | Icon | ico | The picture | image |
| 21 | SVG | svg | The picture, run as nothing | svg |
| 22 | Plain text | txt, text | Its text | text |
| 23 | Log | log | Its text | text |
| 24 | Markdown | md, markdown | Drawn, with no HTML, link or picture followed | markdown |
| 25 | JSON | json | Its source | text |
| 26 | XML | xml | Its source | text |
| 27 | YAML | yaml, yml | Its source | text |
| 28 | TOML, INI and settings files | toml, ini, cfg, conf, env, properties | Its source | text |
| 29 | HTML | html, htm | Its source, never drawn | text |
| 30 | CSS | css, scss | Its source | text |
| 31 | JavaScript | js, mjs, cjs, jsx | Its source | text |
| 32 | TypeScript | ts, tsx | Its source | text |
| 33 | Python | py | Its source | text |
| 34 | PHP | php | Its source | text |
| 35 | SQL | sql | Its source | text |
| 36 | Shell and batch scripts | sh, ps1, bat | Its source, never run | text |
| 37 | Other code | rb, java, kt, swift, go, rs, c, h, cpp, hpp, cs, vue, svelte, lua, pl, r, dart, scala | Its source | text |
| 38 | Subtitles | srt, vtt | Its text | text |
| 39 | LaTeX | tex | Its source | text |
| 40 | A diff or a patch | diff, patch | Its text | text |
| 41 | Mail message | eml | The message, with the mail rules: no script, no remote picture, no link followed | message |
| 42 | Calendar | ics | Its events, earliest first | calendar |
| 43 | Contact card | vcf | Its cards | contacts |
| 44 | ZIP | zip | What is inside, never unpacked | archive |
| 45 | MP3 | mp3 | The player | audio |
| 46 | WAV | wav | The player | audio |
| 47 | M4A and AAC | m4a, aac | The player | audio |
| 48 | Ogg, Opus | ogg, oga, opus | The player | audio |
| 49 | FLAC | flac | The player | audio |
| 50 | MP4 | mp4, m4v | The player | video |
| 51 | QuickTime | mov | The player, when the film inside is one Chromium plays | video |
| 52 | WebM | webm | The player | video |
| 53 | Ogg video | ogv | The player | video |
| 54 | TrueType, OpenType | ttf, otf | A specimen | font |
| 55 | Web fonts | woff, woff2 | A specimen | font |

## Not shown yet, and why

Each of these shows the picture Windows draws of it where Windows has one,
and otherwise a sentence that names the kind of file and offers Open.

| # | Type | Extensions | What it would take |
| --- | --- | --- | --- |
| 56 | HEIC and HEIF photos | heic, heif | A decoder in the main process |
| 57 | TIFF | tif, tiff | A decoder in the main process |
| 58 | Photoshop | psd | A decoder for its flattened picture |
| 59 | Camera raw | dng, cr2, cr3, nef, arw, orf, rw2, raw | The preview picture inside, read out |
| 60 | Illustrator, EPS | ai, eps | A PostScript reader; Windows often has a thumbnail |
| 61 | InDesign | indd | Its own app |
| 62 | Older Excel | xls, xlt | A reader for the binary format, or Excel itself |
| 63 | Outlook message | msg | A reader for Outlook's compound file |
| 64 | E-book | epub, mobi | Its chapters, sanitised as a page |
| 65 | 7-Zip | 7z | A reader for its directory |
| 66 | RAR | rar | A reader for its directory |
| 67 | TAR and GZip | tar, gz, tgz, bz2, xz | A reader for the stream |
| 68 | Matroska, AVI, WMV and older video | mkv, avi, wmv, flv, mpg, mpeg, 3gp | Chromium does not play them |
| 69 | WMA, AIFF and older audio | wma, aiff, aif, amr | Chromium does not play them |
| 70 | MIDI | mid, midi | A synthesiser; not worth it |
| 71 | STL | stl | A 3D viewer bundled in the window (decided separately) |
| 72 | OBJ | obj | The same viewer |
| 73 | PLY | ply | The same viewer |
| 74 | 3MF | 3mf | The same viewer |
| 75 | glTF | gltf, glb | The same viewer; a compressed GLB also needs WebAssembly, which the content policy refuses |
| 76 | FBX | fbx | No small honest reader. Open |
| 77 | STEP | step, stp | No small honest reader. Open |
| 78 | IGES | iges, igs | No small honest reader. Open |
| 79 | SketchUp | skp | Its own app |
| 80 | Blender | blend | Its own app |
| 81 | DXF | dxf | Can be drawn as lines; not yet |
| 82 | DWG | dwg | No open reader. Open |
| 83 | Visio | vsd, vsdx | Its own app |
| 84 | OneNote | one | Its own app |
| 85 | Publisher | pub | Its own app |
| 86 | Design files | sketch, fig, xd | Their own apps |
| 87 | Access and other databases | mdb, accdb, db, sqlite | Not something to preview |
| 88 | Certificates and keys | p12, pfx, pem, cer, crt | Not something to preview |
| 89 | Shortcuts | lnk, url, webloc | Not something to preview |
| 90 | Disk images | iso, dmg | Not something to preview |
| 91 | Windows programs | exe, msi, dll, scr, com, cmd | Never previewed |
| 92 | Other programs | app, apk, jar | Never previewed |
| 93 | Word and Excel templates | dot, dotx, xltx | Open; Word lays out a template only once it is a document |
| 94 | XPS | xps, oxps | Windows can print it to PDF; not yet |
| 95 | PostScript | ps | A PostScript reader |
| 96 | Animated PNG | apng | Not named yet; most arrive as png |
| 97 | JPEG XL | jxl | Chromium does not draw it |
| 98 | Windows metafile | wmf, emf | Windows often has a thumbnail |
| 99 | Comic book archive | cbz, cbr | A ZIP or RAR of pictures; not yet |
| 100 | Unknown | anything else | A sentence and Open |
