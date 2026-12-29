import { snoozeChoices } from "@shared/mail-times";
import type { MenuHandlers } from "../../lib/native-menu";

/** What was chosen from a snooze menu: a moment, a date still to be picked, or back now. */
export type SnoozeRequest = Date | "pick" | "wake";

/**
 * What the snooze items of a conversation's menu do. The time is worked out at
 * the press, not when the menu was drawn.
 */
export function snoozeHandlers(request: (what: SnoozeRequest) => void): MenuHandlers {
	const choose = (id: string) => () => {
		const now = new Date();
		const choice = snoozeChoices(now).find((entry) => entry.id === id);
		// "Later today" pressed just as the evening began still means a few hours on.
		request(choice?.at ?? new Date(now.getTime() + 3 * 3_600_000));
	};
	return {
		"snooze-later-today": choose("later-today"),
		"snooze-tomorrow-morning": choose("tomorrow"),
		"snooze-next-week": choose("next-week"),
		"snooze-pick": () => request("pick"),
		"wake-conversation": () => request("wake"),
	};
}
