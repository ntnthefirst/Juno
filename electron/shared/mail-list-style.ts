/**
 * The one inline style a list carries in a message that leaves the app. A mail
 * client gives a bare `<ul>` a 1em margin and 40px of padding the composer does
 * not draw, so every list with no style of its own is written with this one
 * (the composer on save, the Markdown writer for an agent) and the same list
 * reads the same in the composer, the reader and the recipient's client.
 * `list-style-type` is left out on purpose: a list that has one keeps it.
 */
export const LIST_STYLE = "margin:0;padding-left:24px;";
