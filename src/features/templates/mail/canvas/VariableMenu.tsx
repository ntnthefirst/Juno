import { useEffect, useId, useRef, useState } from "react";
import { VARIABLE_LABELS, VARIABLE_NAMES } from "@shared/mail-variables";
import type { ComposeBlockVariable } from "@shared/types";
import { Icon } from "../../../../components/Icon";

/** What each variable is filled in with for one message, empty where there is nothing. */
export type VariableValues = Record<ComposeBlockVariable, string>;

type VariableMenuProps = {
	values: VariableValues | null;
	/** No text is open or selected, so there is nowhere for a variable to go. */
	disabled: boolean;
	onPick: (name: ComposeBlockVariable) => void;
};

/**
 * The button over the canvas that puts a variable in the text, and its menu.
 *
 * Neither takes the focus: the text being typed in keeps it, and its caret
 * with it, because that is where the variable goes and a text that loses the
 * focus closes. So the menu reads its keys from the window while it is open,
 * and the row they are on is marked rather than focused. Each row says what
 * the variable comes to for this message, or that it has nothing yet.
 */
export function VariableMenu({ values, disabled, onPick }: VariableMenuProps) {
	const root = useRef<HTMLDivElement>(null);
	const id = useId();
	const [wanted, setWanted] = useState(false);
	const [active, setActive] = useState(0);
	const open = wanted && !disabled;

	function pick(name: ComposeBlockVariable): void {
		setWanted(false);
		onPick(name);
	}

	const pickActive = useRef(() => {});
	useEffect(() => {
		pickActive.current = () => pick(VARIABLE_NAMES[active]!);
	});

	useEffect(() => {
		if (!open) return;
		const count = VARIABLE_NAMES.length;
		const outside = (event: PointerEvent) => {
			if (!(event.target instanceof Node && root.current?.contains(event.target))) setWanted(false);
		};
		const close = () => setWanted(false);
		// Before the text and the editor, which have a use for every one of these.
		const keys = (event: KeyboardEvent) => {
			const moves: Record<string, () => void> = {
				Escape: close,
				ArrowDown: () => setActive((at) => (at + 1) % count),
				ArrowUp: () => setActive((at) => (at + count - 1) % count),
				Home: () => setActive(0),
				End: () => setActive(count - 1),
				Enter: () => pickActive.current(),
			};
			// Space picks for whoever reached the button with the keyboard, and is
			// a space for whoever is typing.
			const onButton = event.key === " " && root.current?.contains(document.activeElement);
			const move = onButton ? pickActive.current : moves[event.key];
			if (!move) {
				// Typing goes on in the text, and the menu gets out of its way.
				if (!/^(Shift|Control|Alt|Meta)$/.test(event.key)) close();
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			move();
		};
		document.addEventListener("pointerdown", outside, true);
		window.addEventListener("keydown", keys, true);
		window.addEventListener("resize", close);
		return () => {
			document.removeEventListener("pointerdown", outside, true);
			window.removeEventListener("keydown", keys, true);
			window.removeEventListener("resize", close);
		};
	}, [open]);

	return (
		<div ref={root} className="relative" data-variable-menu>
			<button
				type="button"
				disabled={disabled}
				title={disabled ? "Select a text to add a variable" : "Add a variable to the text"}
				aria-haspopup="menu"
				aria-expanded={open}
				aria-activedescendant={open ? `${id}-${VARIABLE_NAMES[active]}` : undefined}
				onMouseDown={(event) => event.preventDefault()}
				onClick={() => {
					setActive(0);
					setWanted(!open);
				}}
				className={`flex h-[28px] items-center gap-1.5 rounded-[var(--radius-sm)] px-2 text-sm font-[var(--weight-medium)] whitespace-nowrap transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus disabled:opacity-50 ${
					open
						? "bg-[var(--accent-soft)] text-[var(--accent)]"
						: "text-[var(--ink-muted)] enabled:hover:bg-[var(--hover)] enabled:hover:text-[var(--ink)]"
				}`}
			>
				<Icon name="tool-input" size={14} />
				Variable
				<Icon name="chevron-down" size={10} />
			</button>

			{open ? (
				<div
					role="menu"
					aria-label="Variables"
					className="animate-scale absolute top-[calc(100%+4px)] right-0 z-30 w-[276px] rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)] p-1.5 shadow-[var(--shadow-popover)]"
				>
					<p className="px-2.5 pt-1.5 pb-1 text-overline text-[var(--ink-muted)] uppercase">Variables</p>
					{VARIABLE_NAMES.map((name, index) => {
						const value = values?.[name].trim();
						return (
							<button
								key={name}
								id={`${id}-${name}`}
								type="button"
								role="menuitem"
								tabIndex={-1}
								data-variable={name}
								onMouseDown={(event) => event.preventDefault()}
								onMouseEnter={() => setActive(index)}
								onClick={() => pick(name)}
								className={`flex h-8 w-full items-center gap-3 rounded-[var(--radius-md)] px-2.5 text-left text-base text-[var(--ink)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] ${
									index === active ? "bg-[var(--accent-soft)]" : ""
								}`}
							>
								<span className="flex-none">{VARIABLE_LABELS[name]}</span>
								{values ? (
									<span
										className={`min-w-0 flex-1 truncate text-right text-sm ${value ? "text-[var(--ink-muted)]" : "text-[var(--warn)]"}`}
									>
										{value || "No value yet"}
									</span>
								) : null}
							</button>
						);
					})}
					<p className="px-2.5 pt-2 pb-1 text-micro text-[var(--ink-muted)]">Filled in when the message is sent</p>
				</div>
			) : null}
		</div>
	);
}
