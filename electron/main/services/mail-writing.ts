/**
 * How the owner likes a mail laid out as it is typed. The value lives in the
 * settings file, beside the theme, because it is a preference of this
 * installation and not a record of the business.
 */
import type { MailWritingSettings } from "../../shared/types";
import * as settings from "./settings";

export async function get(): Promise<MailWritingSettings> {
	return settings.getMailWriting();
}

/** Only the fields given change. A line spacing that is not a choice is refused. */
export async function update(patch: Partial<MailWritingSettings>): Promise<MailWritingSettings> {
	return settings.setMailWriting(patch);
}
