-- A styled mail is an ordinary mail laid out on the canvas (decision 85). The
-- canvas is kept beside the body it compiles to. Null on every row that
-- exists, which is right: each of them is a plain mail, or a template that
-- was filled and sent in one step and has no canvas of its own.
ALTER TABLE `mail_outbox` ADD `layout_json` text;
