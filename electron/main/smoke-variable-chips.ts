/**
 * Variables on the canvas of a styled mail in `npm run smoke` (decision 106).
 * Never loaded outside it.
 *
 * Presses and keys are sent as the machine would send them, because what is
 * under test is what the browser does with a locked chip: whether the caret
 * stands beside it, whether one Backspace takes it whole, and whether the
 * button leaves the text its focus. The clipboard is the one thing imitated,
 * with events of its own, so a run never touches what somebody has copied.
 */
import type { WebContents } from "electron";
import * as outbox from "./services/mail-outbox";

type VariableChipsWalk = {
	contents: WebContents;
	/** Writes the window as it stands, in both themes. */
	shoot: (name: string) => Promise<void>;
};

const HELPERS = `
	const wait = (ms) => new Promise((r) => setTimeout(r, ms));
	const until = async (find) => {
		for (let at = 0; at < 40; at++) {
			const found = find();
			if (found) return found;
			await wait(100);
		}
		return null;
	};
	const box = () => document.querySelector("[data-canvas-content] [role=textbox]");
	const chips = (root) => [...root.querySelectorAll("[data-juno-variable]")];
	// The text with each chip as its name in square brackets.
	const reads = (root) => {
		const copy = root.cloneNode(true);
		for (const chip of chips(copy)) chip.replaceWith("[" + chip.getAttribute("data-juno-variable") + "]");
		return copy.textContent.replace(/\\u00a0/g, " ");
	};
	const trigger = () => document.querySelector("[data-variable-menu] > button");
	const middle = (el) => {
		const at = el.getBoundingClientRect();
		return { x: Math.round(at.left + at.width / 2), y: Math.round(at.top + at.height / 2) };
	};
	const layers = () => document.querySelectorAll('button[title="Drag to reorder. Alt and an arrow move it too"]').length;
	const key = async (key, code) => {
		document.activeElement?.blur?.();
		document.body.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true }));
		await wait(300);
	};
`;

export async function checkVariableChips({ contents, shoot }: VariableChipsWalk): Promise<void> {
	const ask = (script: string): Promise<unknown> => contents.executeJavaScript(`(async () => { ${HELPERS} ${script} })()`);
	const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

	async function expectText(what: string, wanted: string): Promise<void> {
		await settle();
		const found = await ask(`return box() ? reads(box()) : "no open text";`);
		if (found !== wanted) throw new Error(`Smoke: variable chips: ${what}: "${String(found)}", not "${wanted}"`);
	}

	async function expectOk(what: string, script: string): Promise<void> {
		const found = await ask(script);
		if (found !== "ok") throw new Error(`Smoke: variable chips: ${what}: ${String(found)}`);
	}

	async function press(what: string, find: string): Promise<void> {
		const at = (await ask(`const el = await until(() => ${find}); return el ? middle(el) : null;`)) as { x: number; y: number } | null;
		if (!at) throw new Error(`Smoke: variable chips: no ${what}`);
		contents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...at });
		contents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...at });
		await settle();
	}

	async function keys(...names: string[]): Promise<void> {
		for (const name of names) {
			const [keyCode = "", ...modifiers] = name.split("+").reverse();
			const event = { keyCode, modifiers: modifiers as ("control" | "shift")[] };
			contents.sendInputEvent({ type: "keyDown", ...event });
			contents.sendInputEvent({ type: "keyUp", ...event });
		}
		await settle();
	}

	async function type(text: string): Promise<void> {
		for (const keyCode of text) contents.sendInputEvent({ type: "char", keyCode });
		await settle();
	}

	const before = Number(await ask(`return layers();`));

	// The button puts one in, by the pointer and by the keys, and the text
	// keeps the focus and takes the next letter after the chip.
	await expectOk("a new text", `document.querySelector('button[aria-label="Add text"]').click(); return (await until(box)) ? "ok" : "it did not open";`);
	await settle();
	await type("Dag ");
	await press("Variable button", "trigger()");
	await expectOk(
		"the menu",
		`const rows = [...document.querySelectorAll("[role=menu][aria-label=Variables] [role=menuitem]")];
		if (rows.length !== 5) return rows.length + " rows";
		if (document.activeElement !== box()) return "it took the focus from the text";
		return rows[1].textContent.includes("No value yet") ? "ok" : "a message to nobody has a first name: " + rows[1].textContent;`,
	);
	await shoot("styled-mail-variable-menu");
	await keys("Down", "Return");
	await expectText("picked with the keys", "Dag [first_name]");
	await type(", van ");
	await press("Variable button", "trigger()");
	await press("My name", `document.querySelector("[role=menuitem][data-variable=my_name]")`);
	await type(".");
	await expectText("typing after a chip", "Dag [first_name], van [my_name].");

	// One key takes a whole chip, undo brings it back, and an arrow steps over it.
	await keys("Backspace", "Backspace");
	await expectText("Backspace on a chip", "Dag [first_name], van ");
	await keys("control+Z");
	// The browser takes two of the same key in a row as one step.
	await expectText("undo", "Dag [first_name], van [my_name].");
	await keys("End", "Backspace", "Left");
	await type("x");
	await expectText("typing before a chip", "Dag [first_name], van x[my_name]");
	await keys("Backspace", "End");

	// Braces typed by hand become a chip on the last one, and only for a name that exists.
	await type(" {{date}}{{voornaam}}");
	await expectText("typed braces", "Dag [first_name], van [my_name] [date]{{voornaam}}");
	await keys(...Array.from({ length: "{{voornaam}}".length }, () => "Backspace"));

	// Bold over everything takes the chips along, a copy carries both kinds, and a paste makes chips.
	await keys("control+A", "control+B");
	await expectOk(
		"bold",
		`return chips(box()).every((chip) => Number(getComputedStyle(chip.firstElementChild ?? chip).fontWeight) >= 600) ? "ok" : "a chip was passed over: " + box().innerHTML;`,
	);
	await expectOk(
		"the clipboard",
		`const data = new DataTransfer();
		box().dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }));
		const words = data.getData("text/plain").replace(/\\u00a0/g, " ");
		if (words !== "Dag {{first_name}}, van {{my_name}} {{date}}") return "copied as " + words;
		getSelection().collapseToEnd();
		const paste = new DataTransfer();
		paste.setData("text/plain", " {{project}}");
		box().dispatchEvent(new ClipboardEvent("paste", { clipboardData: paste, bubbles: true, cancelable: true }));
		return "ok";`,
	);
	await expectText("a paste", "Dag [first_name], van [my_name] [date] [project]");

	// At rest it is still chips, and the one with nothing to put in looks it.
	await keys("Escape");
	await expectOk(
		"at rest",
		`await wait(200);
		if (box()) return "Escape left the text open";
		const text = [...document.querySelectorAll('[title="Double-click to edit the text"]')].find((el) => reads(el).startsWith("Dag [first_name], van [my_name] [date]"));
		if (!text) return "the text is not on the canvas with its chips";
		if (text.textContent.includes("{{")) return "it shows braces";
		const [first, mine] = chips(text);
		if (!first.title.includes("no value")) return "the chip does not say it has no value";
		return getComputedStyle(first).backgroundColor === getComputedStyle(mine).backgroundColor ? "a chip without a value looks like any other" : "ok";`,
	);
	await shoot("styled-mail-variables");

	// A heading takes one too, also when it is only selected.
	await ask(`await key("h", "KeyH");`);
	await expectOk("a new heading", `return (await until(box)) ? "ok" : "H opened none";`);
	await type("Voor ");
	await keys("Escape");
	await press("Variable button", "trigger()");
	await press("Client name", `document.querySelector("[role=menuitem][data-variable=client_name]")`);
	await expectText("picked for a selected heading", "Voor [client_name]");
	await shoot("styled-mail-variable-heading");
	await keys("Escape");

	// What is kept is the token: no chip in the canvas or in the message made from it.
	let kept = "";
	for (let tries = 0; tries < 40 && !kept.includes("{{client_name}}"); tries++) {
		await settle();
		const draft = (await outbox.list({})).find((row) => row.subject === "Herinnering: Document");
		const full = draft ? await outbox.get(draft.id) : null;
		kept = JSON.stringify([full?.layout, full?.bodyHtml, full?.bodyText]);
	}
	for (const name of ["first_name", "my_name", "date", "project", "client_name"]) {
		if (!kept.includes(`{{${name}}}`)) throw new Error(`Smoke: variable chips: the draft does not hold {{${name}}}`);
	}
	if (kept.includes("data-juno-variable")) throw new Error("Smoke: variable chips: a chip was written into the draft");

	// The rest of the walk counts on the canvas it had.
	await expectOk(
		"putting the canvas back",
		`for (const start of ["Voor", "Dag First name"]) {
			const text = [...document.querySelectorAll("[data-canvas-content] [data-canvas-id]")].reverse().find((el) => el.textContent.startsWith(start) && !el.querySelector("[data-canvas-id]"));
			if (!text) return "no " + start + " to delete";
			text.click();
			await wait(200);
			await key("Delete", "Delete");
		}
		// The text tool adds what was added last, which was the heading.
		document.querySelector('button[aria-label="Text menu"]').click();
		const plain = await until(() => [...document.querySelectorAll('[role=menu][aria-label="Text menu"] [role=menuitem]')].find((el) => el.textContent.trim().startsWith("Text")));
		if (!plain) return "no Text in the text menu";
		plain.click();
		if (!(await until(box))) return "the text menu added no text";
		box().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		await wait(300);
		await key("Delete", "Delete");
		return layers() === ${before} ? "ok" : layers() + " layers, not ${before}";`,
	);
	console.log("SMOKE_DEMO variables on the canvas are chips: button, braces, Backspace, undo, bold, copy, paste, heading, kept as tokens");
}
