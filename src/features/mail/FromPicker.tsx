import { useEffect, useId, useRef, useState } from "react";
import type { MailAccount } from "@shared/types";
import { Avatar } from "../../components/Avatar";
import { Icon } from "../../components/Icon";

type FromPickerProps = {
	accounts: MailAccount[];
	value: string;
	onChange: (accountId: string) => void;
	disabled?: boolean;
};

function nameOf(account: MailAccount): string {
	return account.smtpHost ? account.email : `${account.email} (cannot send)`;
}

/**
 * Which account a message goes from. A list of its own and not a `<select>`,
 * because each account is shown with its picture.
 */
export function FromPicker({ accounts, value, onChange, disabled = false }: FromPickerProps) {
	const id = useId();
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);
	const rootRef = useRef<HTMLDivElement>(null);
	const listRef = useRef<HTMLUListElement>(null);
	const chosen = accounts.find((account) => account.id === value) ?? null;

	useEffect(() => {
		if (!open) return;
		listRef.current?.focus();
		function outside(event: MouseEvent) {
			if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
		}
		document.addEventListener("mousedown", outside);
		return () => document.removeEventListener("mousedown", outside);
	}, [open]);

	function show() {
		setActive(Math.max(0, accounts.findIndex((account) => account.id === value)));
		setOpen(true);
	}

	function pick(accountId: string) {
		setOpen(false);
		onChange(accountId);
		rootRef.current?.querySelector("button")?.focus();
	}

	function onKeyDown(event: React.KeyboardEvent) {
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			const step = event.key === "ArrowDown" ? 1 : -1;
			setActive((current) => (current + step + accounts.length) % accounts.length);
		} else if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			const account = accounts[active];
			if (account) pick(account.id);
		} else if (event.key === "Escape") {
			// Closes the list and not the message behind it, which checks defaultPrevented.
			event.preventDefault();
			setOpen(false);
			rootRef.current?.querySelector("button")?.focus();
		} else if (event.key === "Tab") {
			setOpen(false);
		}
	}

	return (
		<div ref={rootRef} className="relative">
			<span id={`${id}-label`} className="mb-1.5 block text-sm font-[var(--weight-medium)] text-[var(--ink)]">
				From
			</span>
			<button
				type="button"
				disabled={disabled}
				aria-haspopup="listbox"
				aria-expanded={open}
				aria-labelledby={`${id}-label ${id}-value`}
				onClick={() => (open ? setOpen(false) : show())}
				className="flex h-10 w-full items-center gap-2.5 rounded-[var(--radius-sm)] border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-left text-base text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-50"
			>
				{chosen ? <Avatar name={chosen.label} src={chosen.pictureUrl} size={24} /> : null}
				<span id={`${id}-value`} className="min-w-0 flex-1 truncate">
					{chosen ? nameOf(chosen) : ""}
				</span>
				<Icon name="chevron-down" className="flex-none" />
			</button>
			{open ? (
				<ul
					ref={listRef}
					role="listbox"
					tabIndex={-1}
					aria-labelledby={`${id}-label`}
					aria-activedescendant={`${id}-${active}`}
					onKeyDown={onKeyDown}
					className="animate-scale absolute top-[calc(100%+4px)] right-0 left-0 z-30 max-h-[280px] overflow-y-auto rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)] p-1 shadow-[var(--shadow-popover)] outline-none"
				>
					{accounts.map((account, index) => (
						<li
							key={account.id}
							id={`${id}-${index}`}
							role="option"
							aria-selected={account.id === value}
							onMouseEnter={() => setActive(index)}
							onClick={() => pick(account.id)}
							className={`flex h-10 cursor-default items-center gap-2.5 rounded-[var(--radius-sm)] px-2 text-base ${index === active ? "bg-[var(--hover)]" : ""}`}
						>
							<Avatar name={account.label} src={account.pictureUrl} size={24} />
							<span className="min-w-0 flex-1 truncate">{nameOf(account)}</span>
							{account.id === value ? <Icon name="check" size={14} className="flex-none text-[var(--accent)]" /> : null}
						</li>
					))}
				</ul>
			) : null}
		</div>
	);
}
