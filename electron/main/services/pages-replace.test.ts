import { describe, expect, it } from "vitest";
import { freshDb } from "./file-fixtures";
import * as pages from "./pages";

describe("pages.replaceText", () => {
	it("replaces every exact match and leaves marks and addresses alone", async () => {
		const db = freshDb();
		const made = await pages.create(
			{
				title: "Plan",
				blocks: [
					{ id: "a", type: "text", text: '<b>dinsdag</b> &amp; <a href="https://dinsdag.be">dinsdag</a>' },
					{ id: "b", type: "table", header: ["dag"], rows: [["dinsdag"]] },
					{ id: "c", type: "check", text: "Dinsdag", done: false },
				],
			},
			db,
		);

		const done = await pages.replaceText(made.document.id, "dinsdag", "<vrijdag>", db);

		expect(done.replaced).toBe(3);
		expect(done.page.blocks[0]).toMatchObject({
			text: '<b>&lt;vrijdag&gt;</b> &amp; <a href="https://dinsdag.be/">&lt;vrijdag&gt;</a>',
		});
		expect(done.page.blocks[1]).toMatchObject({ rows: [["<vrijdag>"]] });
		expect(done.page.blocks[2]).toMatchObject({ text: "Dinsdag" });
		expect(done.page.document.title).toBe("Plan");
	});

	it("says when there is nothing to replace", async () => {
		const db = freshDb();
		const made = await pages.create({ title: "Plan" }, db);
		await expect(pages.replaceText(made.document.id, "x", "y", db)).rejects.toThrow(/not on this page/);
		await expect(pages.replaceText(made.document.id, "", "y", db)).rejects.toThrow(/look for/);
	});
});
