import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { standardColumns } from "../columns";
import { projects } from "./clients";

/**
 * What a client still owes on a project, as the owner noted it (decision 116).
 *
 * This is a memory and not an invoice: Juno numbers nothing, sends nothing on
 * its own and takes no money (decision 9). The label is whatever the owner
 * wants to recognise it by, such as the reference from the tool that did send
 * the invoice.
 */
export const projectAmountsDue = sqliteTable(
	"project_amounts_due",
	{
		...standardColumns,
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id),
		label: text("label"),
		amountCents: integer("amount_cents").notNull(),
		currency: text("currency").notNull().default("EUR"),
		/** A day, not an instant: YYYY-MM-DD. */
		dueOn: text("due_on").notNull(),
		paidOn: text("paid_on"),
		/** An https address the owner pasted from their own payment tool. */
		paymentLink: text("payment_link"),
		/** When a reminder draft was last made. It says nothing about whether it was sent. */
		remindedAt: text("reminded_at"),
	},
	(t) => [
		index("project_amounts_due_project_idx").on(t.projectId, t.dueOn),
		index("project_amounts_due_open_idx").on(t.ownerId, t.deletedAt, t.paidOn, t.dueOn),
	],
);
