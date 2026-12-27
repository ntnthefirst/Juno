/**
 * A variable on the canvas is a chip on screen and a token everywhere else.
 * What matters is that drawing a text and writing it back changes nothing:
 * the token is what is stored and what the send fills in.
 */
import { describe, expect, it } from "vitest";
import { chipHtml, VARIABLE_ATTRIBUTE, VARIABLE_NAMES } from "@shared/mail-variables";
import {
	chipCss,
	chipsBackToTokens,
	describeChips,
	hasToken,
	textToChips,
	tokenAtEnd,
	tokensToChips,
} from "./variable-chips";
import { normaliseEditedHtml } from "./inline-html";

describe("a text to chips and back", () => {
	it.each([
		"Dag {{first_name}},",
		"{{first_name}}",
		"{{first_name}}{{my_name}}",
		"{{client_name}} {{first_name}} {{project}} {{date}} {{my_name}}",
		"Dag <b>{{first_name}}</b>, over <i>{{project}}</i>",
		"<b>Dag {{first_name}} en <u>{{client_name}}</u></b>",
		'<a href="https://juno.test/?a=1&amp;b=2">Bekijk {{project}}</a>',
		'<a href="https://juno.test/{{project}}" title="{{date}} > nu">Bekijk</a>',
		"Eerste {{date}}<br>Tweede &lt;b&gt; &amp; {{my_name}}",
		"<li>{{first_name}}</li><li>Punt</li>",
		"Dag {{voornaam}}, {{ first_name }}, {{First_Name}}, {first_name} en {{first_name",
		"",
	])("gives back %s", (html) => {
		const back = chipsBackToTokens(tokensToChips(html));
		expect(back).toBe(html);
		expect(normaliseEditedHtml(back)).toBe(normaliseEditedHtml(html));
		expect(back).not.toContain(VARIABLE_ATTRIBUTE);
	});

	it("draws every variable with the composer's own chip", () => {
		for (const name of VARIABLE_NAMES) expect(tokensToChips(`{{${name}}}`)).toBe(chipHtml(name));
	});

	it("leaves braces that name nothing as words", () => {
		for (const text of ["{{voornaam}}", "{{ first_name }}", "{{First_Name}}", "{first_name}", "{{first_name}"]) {
			expect(tokensToChips(text)).toBe(text);
			expect(hasToken(text)).toBe(false);
		}
	});

	it("leaves a token in a link's address alone", () => {
		const html = '<a href="https://juno.test/{{project}}">{{project}}</a>';
		expect(tokensToChips(html)).toBe(`<a href="https://juno.test/{{project}}">${chipHtml("project")}</a>`);
	});

	it("escapes the words of a heading and not its chips", () => {
		expect(textToChips('<b> & {{first_name}}')).toBe(`&lt;b&gt; &amp; ${chipHtml("first_name")}`);
	});
});

describe("formats beside and on a chip", () => {
	it("keeps a format round a chip", () => {
		expect(chipsBackToTokens(`Dag <b>${chipHtml("first_name")}</b>,`)).toBe("Dag <b>{{first_name}}</b>,");
	});

	it("puts a format the browser wrote inside a chip round its token", () => {
		const span = `<span ${VARIABLE_ATTRIBUTE}="first_name" contenteditable="false">`;
		expect(chipsBackToTokens(`Dag ${span}<b>First name</b></span>,`)).toBe("Dag <b>{{first_name}}</b>,");
		expect(chipsBackToTokens(`${span}<a href="https://juno.test"><u>First name</u></a></span>`)).toBe(
			'<a href="https://juno.test"><u>{{first_name}}</u></a>',
		);
	});

	it("writes the token whatever attributes the browser added", () => {
		expect(chipsBackToTokens(`<span style="color: red" ${VARIABLE_ATTRIBUTE}="date" title="Date">Date</span>`)).toBe("{{date}}");
	});
});

describe("typing braces", () => {
	it("knows a token on its last brace and no sooner", () => {
		expect(tokenAtEnd("Dag {{first_name}}")).toBe("first_name");
		expect(tokenAtEnd("Dag {{first_name}")).toBeNull();
		expect(tokenAtEnd("Dag {{first_name}},")).toBeNull();
		expect(tokenAtEnd("Dag {{voornaam}}")).toBeNull();
	});
});

describe("a variable with no value", () => {
	it("says so on its chip and on no other", () => {
		const drawn = describeChips(tokensToChips("{{project}} {{date}}"), ["project"]);
		expect(drawn).toContain('title="Project has no value for this message yet"');
		expect(drawn).toContain('title="Date, filled in when the message is sent"');
		expect(chipsBackToTokens(drawn)).toBe("{{project}} {{date}}");
	});

	it("has a rule of its own only while it is missing", () => {
		expect(chipCss([])).not.toContain("--canvas-chip-empty");
		expect(chipCss(["project"])).toContain(`[${VARIABLE_ATTRIBUTE}="project"]{background:var(--canvas-chip-empty)`);
	});
});
