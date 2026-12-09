import { Avatar } from "../../components/Avatar";

type PlaceLabelProps = {
	client: string | null;
	project: string | null;
};

/** Where a document is kept, as one line: the client's avatar, then "Client / Project", or Files under neither. */
export function PlaceLabel({ client, project }: PlaceLabelProps) {
	const lead = client ?? project;
	if (!lead) return <span className="truncate">Files</span>;
	return (
		<span className="flex min-w-0 items-center gap-2">
			<Avatar name={lead} size={20} shape="square" />
			<span className="truncate">{client && project ? `${client} / ${project}` : lead}</span>
		</span>
	);
}
