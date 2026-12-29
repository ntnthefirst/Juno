# MCP rules

How the agent surface is built: one tool per service capability, named the same
way every time, and never firing something irreversible on its own.

---

## 1. MCP is an adapter, not a feature

Decision 2 in [../../docs/decisions.md](../../docs/decisions.md) restated as
something you can check in a diff:

- A tool file in `electron/main/mcp/<domain>.ts` declares tools and calls
  `services/<domain>.ts`. That is all it does.
- **If a diff adds logic to an MCP file, it is in the wrong file.** No `if` that
  decides a business outcome, no DB import, no second service call sequenced into
  a transaction, no default value the IPC adapter does not also apply.
- A capability that exists in the UI and not as a tool is an unfinished feature,
  not a backlog item. They ship in the same commit.
- If a service function is awkward to expose (it takes a `BrowserWindow`, returns
  a React-shaped object, needs three calls to do one thing), fix the service.
  Special-casing the adapter hides the problem in the place nobody reads.

## 2. Naming: `domain.verb`

Lowercase, dot-separated, singular domain, one verb.

```
clients.list          clients.get          clients.create
clients.update        clients.archive      clients.get_full
mail.sync             mail.search          mail.get_thread
mail.draft            mail.reply           mail.forward
documents.render      documents.sign       documents.duplicate
calendar.list_events  calendar.create_event
reminders.list        reminders.complete
```

- The domain matches the service file name. `clients.*` is `services/clients.ts`.
- Verbs are reused across domains, so an agent can guess: `list`, `get`, `search`,
  `create`, `update`, `archive`, `delete`. Don't invent `fetch`, `retrieve`,
  `getAll`, `remove`.
- Multi-word verbs are `snake_case`: `mail.get_thread`, not `mail.getThread`.
- Two suffixes are reused the same way. `_full` is the read that brings what
  belongs to a record with it (`clients.get_full`, `projects.get_full`,
  `mail.threads.get_full`), beside a plain `get` that stays small. `_many` is
  the same act on a list of ids (`clients.delete_many`, `documents.move_many`).
- A tool is never named after a screen. `clients.list`, not `clients.table_view`.

## 3. Arguments and returns

- **Arguments are a flat object with a declared schema and a description per
  field.** No positional arguments, no free-form string an agent has to format.
  The description is what stops a wrong call, so write it for a reader who has
  never seen the schema: "VAT number in BE0123456789 format".
- Ids are ids. A tool takes `client_id`, never "the client named Jansen". Name
  resolution is `clients.search`, a separate call.
- **Returns are the service's typed row, serialised, with no reshaping.** Dates
  stay UTC ISO-8601 strings, money stays integer cents ([data.md](data.md)).
  Formatting for a human is the caller's job, not the tool's.
- **A result is sent once** (decision 86): compact JSON in one text block, with
  no `structuredContent`, because no tool declares an `outputSchema`. The host
  does that for every tool; a tool never formats its own reply.
- List tools take `limit` and `cursor` and default to a bounded page. A tool that
  can return 40,000 mail rows will, once, into a context window.
- **A list row has no body.** A document's HTML, a draft's text and a message's
  body belong to the single read. When the window's list needs the field, the
  service takes an option (`withBody`) and both adapters pass it; the adapter
  never strips a field itself.
- **A read that returns much says where it stopped.** A page of messages names
  the offset of the next one, a body that was cut says so and gives its whole
  length, and a count beside a shortened list is the real count. A reader that
  cannot tell a cut answer from a whole one will act on half of it.
- **A picture is returned by marking it, never by a path or an address.** The
  service returns `agentContent(value, pictures)` (`shared/agent-content.ts`)
  and the host sends each picture as an image block. Only
  `services/agent-pictures.ts` makes one (decision 87).
- Errors come back as a typed failure with a message that says what to do next
  ([writing.md](writing.md)), not a stack trace and not a bare `false`.
- Every tool is scoped by `owner_id` and filters soft-deleted rows, exactly like
  the UI does. The agent is not an admin.

## 4. Read-only versus side-effectful, and the confirmation rule

Every tool declares which it is, in its description and in a `sideEffect` flag on
the registration. There is no third category.

**Read-only** (safe to call unattended, any number of times): `clients.list`,
`clients.get`, `clients.get_full`, `mail.search`, `mail.get_thread`,
`mail.threads.get_full`, `calendar.list_events`, `reminders.list`,
`documents.list_unfiled`, `documents.view`.

**Side-effectful**: everything that writes, and in particular everything that
**signs, deletes or files something**: `documents.sign`, `documents.file`,
`clients.delete`, `clients.remove_details`, `calendar.create_event` when it
invites someone.

**An agent never signs** (decision 110). `documents.suggest_signature` parks a
request whose card opens the signing page for the owner and signs nothing.
Do not add a tool that signs, and no grant covers the suggestion.

**Sending mail is on this list, in exactly one shape** (decisions 44 and 85).
An agent writes drafts, plain ones with `mail.draft`, `mail.reply` and
`mail.forward` and styled ones with `mail.styled.create`, which open in the
editor, and asks to
send one with `mail.send`. That parks in the Agent tab with the whole message
as a preview, and nothing shows in the mail screen. A styled mail is a draft
like any other and is never a reply. Do not add a tool that queues or retries a
send, or a second way to send. A time on a queued message (`send_after`,
decision 117) changes when it goes and never whether it was approved, and no
grant covers a timed send. `accountant.send` is the same send with the
recipient fixed by a setting (decision 111): it makes its drafts and queues
them through the same outbox function. `calendar.invite` and
`calendar.cancel_invitation` are the same again with the guests of an event as
the recipients (decision 112). The host test names all four.

The rule, and it does not bend:

> A tool that sends, signs, deletes or files something requires explicit
> confirmation from the user in the app before it executes, and must never fire
> unattended. Not on a timer, not as a step inside an automation, not because the
> agent is confident.

In practice:

- The tool call does not perform the action. It creates a **pending action** the
  user sees, with the full rendered payload (the actual email body, the actual
  PDF, the actual rows to be deleted) and an approve or reject choice. The tool
  returns "pending, id X". Approval happens in the UI, by a person.
- The confirmation is enforced in the **service**, not the tool. A service that
  can be made to send without an approval record is the bug; the adapter cannot be
  the only gate, because IPC would then skip it.
- A rejected or expired pending action is never retried automatically.
- **Consent is per action unless a person widens one yes on the request**
  (decision 96, amending 44 and 57). Beside Approve the window offers this one
  only, this and the rest of the batch, and anything like it in this
  conversation, and says in a sentence what each covers before it is given. A
  wider choice makes a **grant**: a permission row, a ceiling on the count
  (20 unless changed, 100 at most), a time (30 minutes unless changed, four
  hours at most), what it is limited to (the clients the recipients belong to,
  else the exact addresses, else the mailbox) and the one client that asked.
  Anything outside it parks as before. It ends when the count is used, when
  the time passes, when Juno locks or quits, when the client is taken out or
  the server stops, and when the owner ends it. It lives in memory, never in
  a setting, and every action under it writes an audit row with the grant id.
  There is still no standing permission: a grant is a short, narrow, visible
  yes that a person gave on one request.
- **A grant can never cover** a signature, anything in the Delete row, a
  mailbox rule, a calendar subscription, or anything an automation runs. The
  service refuses to make one, and the call is checked again when it is
  matched (`grantRefusal` in `shared/agent-grants.ts`).
- **No tool makes, widens, renews, lists or ends a grant.** That is IPC only,
  a person in the window, as approving is. A grant is made and matched in the
  services (`agent-grants.ts`, `agent-actions.ts`, `agent-permissions.ts`),
  never in an adapter.
- Bulk operations are one pending action listing every affected row, not N
  approvals and not one blanket yes. A grant is how twenty separate requests
  get one yes, and it is chosen, bounded and shown; a bulk tool is not a
  grant.
- **A tool has one permission row, so a call that mixes kinds is two tools.**
  The gate judges a call by its tool's name. Adding and editing a client's
  details is `clients.update_details`, in the change row; taking some away is
  `clients.remove_details`, in the delete row, because a removal has to wait
  for a person whatever the levels say. Do not give a change tool an argument
  that removes.
- **A request that could never run is refused when it is made.** A tool whose
  call a person will be asked about has a `prepare` that checks it first (a
  bulk change is rehearsed in a transaction and rolled back, `rehearse` in
  `services/bulk.ts`), so nobody approves something that then fails.

**One exception, and it is narrow (decision 64): a mailbox rule the owner wrote and
switched on.** It files mail on its own, after each sync, on mail that arrives
after it exists, because it is the owner's standing instruction and not a
choice an agent made. It covers the owner's rules only. An agent may create,
change, reorder or remove a rule only through this gate: `mail.rules.create`,
`update` and `reorder` are in the Send row and `delete` in the Delete row, so they
park whatever the levels say, and the owner reads the whole rule in plain words
before approving. No other tool, and no automation, gains the right to file.

**Making Juno fetch an address is the same kind of decision (decision 74).**
`calendar.subscriptions.preview`, `create`, `update` and `refresh` are in the
Send row, so they park whatever the levels say and the owner reads the address
before Juno goes to it. A subscription is a standing instruction to keep
fetching, and the address can be a secret.

Writes that only touch local records (`clients.update`, `reminders.complete`,
`time.*`, `mail.blocks.*`) and mail drafts are the rows the owner may set to Allow
under Settings > MCP > Permissions (decision 57). At Allow they execute directly;
at Ask first they park; at Off they are refused with a sentence naming the
setting. They are still marked side-effectful so they are excluded from anything
that runs on a schedule without a person watching.

**Every tool belongs to exactly one permission row**, in `TOOL_ROWS` in
`services/agent-permissions.ts`, and `host.test.ts` fails for a tool that has no
row. Send, sign, file and delete are the rows that can never be Allow: the
service refuses to store it, the settings file is clamped when read, and the gate
parks them whatever it reads. A new tool picks its row in the same commit.

## 5. Automations are recorded sequences of tool calls

An automation is not a second engine (decision 2). It is a stored list of service
calls with their arguments, replayed in order.

- Stored in its own table with the five standard columns, each step referencing a
  tool name and an argument object.
- Replay goes through the same service functions, so the same validation and the
  same confirmation gate apply. An automation cannot send mail unattended for the
  same reason an agent cannot.
- A step that hits a pending action stops the run and waits. It does not skip and
  it does not continue past it.
- **An automation may not add, change or remove a mailbox rule.** The gate
  refuses `mail.rules.*` writes from an automation outright and an automation
  cannot be saved with one as a step (decision 64). Reading rules is fine.
- **A level of Allow does not apply to a step.** An automation is unattended, so
  any step that is not a plain read parks, whatever the permission says
  (decision 57).
- **A grant never covers a step** (decision 96). A step's call is matched
  against no grant, whatever the owner granted a client a moment before, and a
  request an automation made offers only "this one only".
- Every run writes a log row: which steps ran, what they returned, where it
  stopped. An automation nobody can audit is an automation nobody should trust.

## 6. Adding a tool without touching the service

The normal case, and it should take one small file change.

1. The service function already exists and is used by the UI.
2. Add the tool declaration in `electron/main/mcp/<domain>.ts`: name, description,
   argument schema, `sideEffect` flag.
3. The handler is one line that calls the service and returns its result.
4. Register it in `electron/main/mcp/index.ts`.
5. Write the description as instructions to a stranger, then check it: a tool
   named well with a bad description gets called at the wrong time.

If step 3 cannot be one line, stop and fix the service first.

## 7. What NOT to do

- Don't expose a `sql.query` tool, a `fs.read` tool, or anything that takes a raw
  path or statement. See [security.md](security.md).
- Don't expose a tool that returns a credential, in any form, masked or not.
- Don't expose a tool that returns a file's bytes. Words come from
  `documents.preview` and a look from `documents.view`, which sends a drawing of
  the file, scaled down and encoded again, and never fetches a picture a mail
  only points at ([security.md](security.md) section 4).
- Don't let a description grow without looking at `mcp/tool-budget.test.ts`.
  Every client reads the whole tool list on every connection.
- Don't add a tool that drives the UI ("open the clients screen"). The agent
  operates the business, not the window. The right-click menus (`menu.show`,
  decision 59) are interface only for the same reason, and so is reading the
  system clipboard for a paste (decision 82): what a paste makes, an agent
  makes with `documents.duplicate`, `documents.copy` and
  `documents.create_file`.
- Don't let a tool be the only caller of a service function. If the UI cannot do
  it, question whether it should exist.
- Don't version tools by suffix (`clients.list_v2`). Change the schema and the
  description together, in one commit.
- Don't add a tool that lets a client in, makes an access token, removes one or
  switches the server on or off, or that makes, widens, renews, lists or ends a
  grant. Those are a person's decisions, over IPC only,
  for the reason `agent.approve` has no tool ([security.md](security.md) section 9).
