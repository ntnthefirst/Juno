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
| 25 | JSON | json | Lines that fold, in colour; its source when it is not valid or past 8 MB | text |
| 26 | XML | xml | The same, with no entity or DOCTYPE followed | text |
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
| 56 | TIFF | tif, tiff | The first page, decoded to a picture. Tiled, 16-bit and CMYK files show the thumbnail | picture |
| 57 | Photoshop | psd | Its flattened picture, or the thumbnail inside when that is not RGB or grey | picture |
| 58 | Camera raw | dng, cr2, cr3, nef, arw, orf, rw2 | The largest JPEG the file carries, never developed | picture |
| 59 | Older Excel | xls, xlt | Its cells, from Excel 97 to 2003; a protected or older workbook says so | legacy-sheet |
| 60 | Outlook message | msg | The message, as a saved mail is | message |
| 61 | EPUB | epub | Its chapters in order as one page, with only the pictures inside the book | ebook |
| 62 | 7-Zip | 7z | What is inside, never unpacked; a locked header says so | archive |
| 63 | RAR | rar | What is inside, never unpacked; a locked header says so | archive |
| 64 | TAR and GZip | tar, gz, tgz | What is inside, read from the headers as the stream passes | archive |
| 65 | bzip2 and xz | bz2, tbz2, xz, txz | What is inside a tar, read from its headers as the stream passes; a single file as one row sized from the index or by counting, with a ceiling | archive |
| 66 | Kindle e-book | mobi, azw | Its chapters in order as one page, with only the pictures inside the book; a locked book, the Huffman compression and the KF8 layout say so | ebook |
| 67 | HEIC and HEIF photos | heic, heif | The primary picture, turned as the file says, decoded to a picture | picture |
| 68 | STL | stl | The model, to turn and zoom, solid or as edges | model |
| 69 | OBJ | obj | The same; its materials are in another file and are not read | model |
| 70 | PLY | ply | The same, with the colours it carries | model |
| 71 | 3MF | 3mf | The same | model |
| 72 | glTF | gltf, glb | The same, with plain colours and no textures; a compressed one, or one with its shape in separate files, says so | model |
| 73 | DXF | dxf | Its lines and words; hatches and solids are counted, a binary DXF says so | drawing |

## Not shown yet, and why

Each of these shows the picture Windows draws of it where Windows has one,
and otherwise a sentence that names the kind of file and offers Open.

| # | Type | Extensions | What it would take |
| --- | --- | --- | --- |
| 74 | Plain raw | raw | No header to say which camera wrote it |
| 75 | Illustrator, EPS | ai, eps | A PostScript reader; Windows often has a thumbnail |
| 76 | InDesign | indd | Its own app |
| 77 | Matroska, AVI, WMV and older video | mkv, avi, wmv, flv, mpg, mpeg, 3gp | Chromium does not play them |
| 78 | WMA, AIFF and older audio | wma, aiff, aif, amr | Chromium does not play them |
| 79 | MIDI | mid, midi | A synthesiser; not worth it |
| 80 | FBX | fbx | No small honest reader. Open |
| 81 | STEP | step, stp | No small honest reader. Open |
| 82 | IGES | iges, igs | No small honest reader. Open |
| 83 | SketchUp | skp | Its own app |
| 84 | Blender | blend | Its own app |
| 85 | DWG | dwg | No open reader. Open |
| 86 | Visio | vsd, vsdx | Its own app |
| 87 | OneNote | one | Its own app |
| 88 | Publisher | pub | Its own app |
| 89 | Design files | sketch, fig, xd | Their own apps |
| 90 | Access and other databases | mdb, accdb, db, sqlite | Not something to preview |
| 91 | Certificates and keys | p12, pfx, pem, cer, crt | Not something to preview |
| 92 | Shortcuts | lnk, url, webloc | Not something to preview |
| 93 | Disk images | iso, dmg | Not something to preview |
| 94 | Windows programs | exe, msi, dll, scr, com, cmd | Never previewed |
| 95 | Other programs | app, apk, jar | Never previewed |
| 96 | Word and Excel templates | dot, dotx, xltx | Open; Word lays out a template only once it is a document |
| 97 | XPS | xps, oxps | Windows can print it to PDF; not yet |
| 98 | PostScript | ps | A PostScript reader |
| 99 | Animated PNG | apng | Not named yet; most arrive as png |
| 100 | JPEG XL | jxl | Chromium does not draw it |
| 101 | Windows metafile | wmf, emf | Windows often has a thumbnail |
| 102 | Comic book archive | cbz, cbr | A ZIP or RAR of pictures; not yet |
| 103 | Unknown | anything else | A sentence and Open |
