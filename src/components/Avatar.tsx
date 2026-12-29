import { useState } from "react";
import { initialsOf, toneClassOf } from "../lib/avatar-tone";

type AvatarProps = {
	/** A person, a business or a project. The initials and the tint both come from it. */
	name: string;
	/** Square, in pixels. Defaults to 28. */
	size?: number;
	/** Businesses and projects are squares with soft corners, people are round. */
	shape?: "round" | "square";
	/** A picture to show instead of the initials, which stay when it cannot be drawn. */
	src?: string | null;
};

/**
 * Initials on a soft tint: every record here is typed in by the owner, so this
 * is what tells two rows apart when the eye is going down a list. The one
 * photograph is the picture an owner chooses for a mail account.
 */
export function Avatar({ name, size = 28, shape = "round", src = null }: AvatarProps) {
	// The address that failed to load, so a new picture is tried again.
	const [failed, setFailed] = useState<string | null>(null);
	const rounding = shape === "round" ? "rounded-[var(--radius-full)]" : "rounded-[var(--radius-md)]";

	if (src && failed !== src) {
		return (
			<img
				src={src}
				alt=""
				aria-hidden
				draggable={false}
				onError={() => setFailed(src)}
				style={{ width: size, height: size }}
				className={`inline-block flex-none select-none object-cover ring-1 ring-inset ring-[var(--ink)]/[0.06] ${rounding}`}
			/>
		);
	}

	return (
		<span
			aria-hidden
			style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.38)) }}
			className={[
				"inline-flex flex-none select-none items-center justify-center font-[var(--weight-semibold)] leading-none ring-1 ring-inset ring-[var(--ink)]/[0.06]",
				rounding,
				toneClassOf(name),
			].join(" ")}
		>
			{initialsOf(name)}
		</span>
	);
}
