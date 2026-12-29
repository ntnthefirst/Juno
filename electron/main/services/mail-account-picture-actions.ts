/**
 * Asking for an account's picture. Apart from mail-account-pictures.ts so that
 * stays testable in plain Node. The window never holds the path: the file is
 * picked, read and copied here.
 */
import { readFileSync, statSync } from "node:fs";
import { dialog } from "electron";
import type { MailAccount } from "../../shared/types";
import * as pictures from "./mail-account-pictures";

export async function chooseAccountPicture(id: string): Promise<MailAccount | null> {
	const result = await dialog.showOpenDialog({
		title: "Choose a picture",
		properties: ["openFile"],
		filters: [{ name: "Picture", extensions: ["png", "jpg", "jpeg", "gif", "webp"] }],
	});
	if (result.canceled || result.filePaths.length === 0) return null;
	const source = result.filePaths[0]!;
	if (statSync(source).size > pictures.MAX_PICTURE_BYTES) {
		throw new Error("That picture is larger than 5 MB. Shrink it first.");
	}
	return pictures.store(id, new Uint8Array(readFileSync(source)));
}
