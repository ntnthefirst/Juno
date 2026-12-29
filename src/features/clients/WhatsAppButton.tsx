import { IconButton } from "../../components/IconButton";

type WhatsAppButtonProps = {
	/** The wa.me address, from `whatsappUrl`. */
	url: string;
	/** Told what went wrong when the address could not be opened. */
	onFailed: (message: unknown) => void;
};

/** Opens a chat with a number in the system browser, the way a link on a page is opened. */
export function WhatsAppButton({ url, onFailed }: WhatsAppButtonProps) {
	return (
		// A value is edited by a double click, which this button is not part of.
		<span className="flex flex-none" onDoubleClick={(event) => event.stopPropagation()}>
			<IconButton icon="chat" label="Message on WhatsApp" onClick={() => void window.juno.pages.openLink(url).catch(onFailed)} />
		</span>
	);
}
