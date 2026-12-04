# File type icons

Shown only to say what kind of file something is: a document, a mail
attachment, a project file, the preview header.

They are drawn for Juno, by `scripts/make-file-icons.mjs`. Every icon is the
same page with a folded corner, in the outline the rest of the interface is
drawn in, on a soft tint of its own colour. A type is told by the colour
people know it by (red for a PDF, blue for a Word document, green for a
sheet) and by one small mark for its family: lines for a document, a grid for
a sheet, a screen for slides, a picture, a play mark, sound, a zip, code, a
calendar.

To change a colour or a mark, change the script and run it again:

```
node scripts/make-file-icons.mjs
```

The extension in a file name is the icon that type gets. `image.svg` is the
generic picture and `blank.svg` the generic page, used when a type has no
icon of its own. `src/lib/file-type-icon.ts` sends the types without one to
the nearest family or the blank page.

The colours are mid tones, so one file reads on the light surfaces and the
dark ones. They are images and are never recoloured (decision 80).
