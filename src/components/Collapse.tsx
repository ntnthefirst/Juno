import type { ReactNode } from "react";

type CollapseProps = {
	open: boolean;
	children: ReactNode;
};

/**
 * What a heading opens and closes under itself: an account's folders, a
 * folder's own. The height moves by animating the grid row between 1fr and
 * 0fr, which the browser does without measuring the content, and the content
 * fades with it.
 *
 * Closed content stays mounted, so it is made inert and invisible: no Tab stop
 * and nothing for a screen reader inside a list nobody can see. The clip keeps
 * a few pixels of margin so a focus ring on the first or the last row is not
 * cut off while open.
 */
export function Collapse({ open, children }: CollapseProps) {
	return (
		<div
			className={[
				"grid transition-[grid-template-rows,opacity,visibility] duration-[var(--duration-base)] ease-[var(--ease-smooth)]",
				open ? "grid-rows-[1fr] opacity-100" : "invisible grid-rows-[0fr] opacity-0",
			].join(" ")}
		>
			<div className="min-h-0 overflow-y-clip [overflow-clip-margin:4px]" inert={!open}>
				{children}
			</div>
		</div>
	);
}
