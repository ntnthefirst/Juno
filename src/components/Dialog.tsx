import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { nudge } from "../lib/motion";

const FOCUSABLE = [
	"a[href]",
	"button:not([disabled])",
	"input:not([disabled])",
	"select:not([disabled])",
	"textarea:not([disabled])",
	'[tabindex]:not([tabindex="-1"])',
].join(", ");

type DialogProps = {
	title: string;
	onClose: () => void;
	children: ReactNode;
	/**
	 * narrow for a confirmation, base for a form, wide for a document preview,
	 * which has to be near A4 proportions to be worth looking at.
	 */
	width?: "narrow" | "base" | "form" | "wide";
	/** The buttons of a popup that holds a form, right-aligned along its foot. */
	actions?: ReactNode;
};

/**
 * A modal earns its surface because it floats: border, radius and a shadow say
 * it is above the page. See brand/BRAND.md section 7.
 *
 * Escape and its own buttons close it. A press on the page behind does not:
 * the popup blinks to say it is waiting for an answer (decision 107), so a
 * stray click never throws away what was typed.
 */
export function Dialog({ title, onClose, children, width = "base", actions }: DialogProps) {
	const panel = useRef<HTMLDivElement>(null);
	const labelId = useId();

	// Focus moves in on mount and back to whatever opened the dialog on unmount.
	useEffect(() => {
		const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		const node = panel.current;
		const first = node?.querySelector<HTMLElement>(FOCUSABLE);
		(first ?? node)?.focus();
		return () => opener?.focus();
	}, []);

	useEffect(() => {
		function onKeyDown(event: KeyboardEvent) {
			const node = panel.current;
			if (!node) return;

			if (event.key === "Escape") {
				event.preventDefault();
				onClose();
				return;
			}

			if (event.key !== "Tab") return;

			const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE));
			if (items.length === 0) {
				event.preventDefault();
				node.focus();
				return;
			}

			const first = items[0];
			const last = items[items.length - 1];
			const active = document.activeElement;
			const outside = !(active instanceof Node) || !node.contains(active);

			if (event.shiftKey && (active === first || outside)) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && (active === last || outside)) {
				event.preventDefault();
				first.focus();
			}
		}

		document.addEventListener("keydown", onKeyDown, true);
		return () => document.removeEventListener("keydown", onKeyDown, true);
	}, [onClose]);

	return createPortal(
		<div
			data-popover-root
			className="animate-fade fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-[var(--ink)]/25 p-8"
			onMouseDown={(event) => {
				if (event.target === event.currentTarget && panel.current) {
					event.preventDefault();
					nudge(panel.current);
				}
			}}
		>
			<div
				ref={panel}
				role="dialog"
				aria-modal="true"
				aria-labelledby={labelId}
				tabIndex={-1}
				className={`animate-scale w-full rounded-[var(--radius-xl)] bg-[var(--surface)] focus:outline-none ${
					width === "narrow"
						? "max-w-[440px]"
						: width === "wide"
							? "max-w-[860px]"
							: width === "form"
								? "max-w-[640px]"
								: "max-w-[560px]"
				}`}
				style={{ boxShadow: "var(--shadow-modal)" }}
			>
				<h2
					id={labelId}
					className="px-6 pt-6 text-lg font-[var(--weight-medium)]"
				>
					{title}
				</h2>
				<div className="px-6 pt-3 pb-6">{children}</div>
				{actions ? (
					<div className="flex items-center justify-end gap-2 border-t border-[var(--line)] px-6 py-4">{actions}</div>
				) : null}
			</div>
		</div>,
		document.body,
	);
}
