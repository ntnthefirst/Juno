import { useState } from "react";
import { Button } from "./Button";

type MediaPreviewProps = {
	/** An `app://preview/` address, for the player only. */
	url: string;
	name: string;
	media: "audio" | "video";
	/** Opens the file in its app, offered when the player cannot play it. */
	onOpen?: () => void;
};

/**
 * A recording played by the player Chromium has (decision 95), on the same
 * well a picture sits on. Nothing plays until it is asked to. A file the
 * player cannot read, such as a film in a format Chromium does not know,
 * says so and offers its own app instead of a player that stays at zero.
 */
export function MediaPreview({ url, name, media, onOpen }: MediaPreviewProps) {
	const [failed, setFailed] = useState(false);
	if (failed) {
		return (
			<div className="animate-fade flex h-full flex-col items-center justify-center gap-3 bg-[var(--sunken)] p-8 text-center">
				<p className="text-base font-[var(--weight-medium)]">This recording cannot be played here</p>
				<p className="max-w-[52ch] text-sm text-[var(--ink-muted)]">Juno plays the common formats only. Open it in its app to play it.</p>
				{onOpen ? (
					<Button size="dense" onClick={onOpen}>
						Open in its app
					</Button>
				) : null}
			</div>
		);
	}
	return (
		<div className="animate-fade flex h-full min-h-0 items-center justify-center bg-[var(--sunken)] p-6">
			{media === "video" ? (
				<video
					src={url}
					controls
					preload="metadata"
					aria-label={name}
					onError={() => setFailed(true)}
					className="max-h-full max-w-full rounded-[var(--radius-sm)] bg-[var(--ink)]"
				/>
			) : (
				<audio src={url} controls preload="metadata" aria-label={name} onError={() => setFailed(true)} className="w-full max-w-[520px]" />
			)}
		</div>
	);
}
