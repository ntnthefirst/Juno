/**
 * Which reader lists an archive, chosen by its name and checked against its
 * bytes. A ZIP is listed in the main process from its directory
 * (`archive-list.ts`); the rest need the worker, because a header may be
 * compressed and a `.tar.gz` is inflated as a stream.
 *
 * No Electron import.
 */
import { list7z } from "./archive-7z";
import { isTarBzip2Name, listPlainBzip2, listTarBzip2 } from "./archive-bzip2";
import { isTarGzName, listPlainGzip, listTarGzip } from "./archive-gzip";
import type { ArchiveListing } from "./archive-listing";
import { listRar } from "./archive-rar";
import { listTar } from "./archive-tar";
import { isTarXzName, listPlainXz, listTarXz } from "./archive-xz";

export type ArchiveFormat = "zip" | "tar" | "gzip" | "bzip2" | "xz" | "rar" | "7z";

export function archiveFormatOf(fileName: string): ArchiveFormat | null {
	const extension = fileName.slice(fileName.lastIndexOf(".") + 1).toLowerCase();
	if (extension === "zip") return "zip";
	if (extension === "tar") return "tar";
	if (extension === "gz" || extension === "tgz" || extension === "taz") return "gzip";
	if (extension === "bz2" || extension === "tbz2" || extension === "tbz") return "bzip2";
	if (extension === "xz" || extension === "txz") return "xz";
	if (extension === "rar") return "rar";
	if (extension === "7z") return "7z";
	return null;
}

/** What the archive holds, or null when the bytes are not what the name says or cannot be read. */
export async function readArchive(bytes: Uint8Array, fileName: string, maxRows: number): Promise<ArchiveListing | null> {
	switch (archiveFormatOf(fileName)) {
		case "tar":
			return listTar(bytes, maxRows);
		case "gzip":
			return isTarGzName(fileName) ? listTarGzip(bytes, maxRows) : listPlainGzip(bytes, fileName);
		case "bzip2":
			return isTarBzip2Name(fileName) ? listTarBzip2(bytes, maxRows) : listPlainBzip2(bytes, fileName);
		case "xz":
			return isTarXzName(fileName) ? listTarXz(bytes, maxRows) : listPlainXz(bytes, fileName);
		case "rar":
			return listRar(bytes, maxRows);
		case "7z":
			return list7z(bytes, maxRows);
		default:
			return null;
	}
}

/** The sentence for an archive whose names are encrypted. */
export function lockedSentence(fileName: string): string {
	const format = archiveFormatOf(fileName);
	return `This ${format === "7z" ? "7-Zip" : "RAR"} archive is locked with a password.`;
}
