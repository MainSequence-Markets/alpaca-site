---
name: tickets
description: Open, read, comment on and send to Main Sequence support the tickets of an Organization, and attach the runs, releases, Agents and other records a problem is about. Use to write down a problem for the Organization or for Main Sequence support; do not use for GitHub issues on a repository.
---

# Main Sequence Tickets

A ticket is a problem written down in one Organization Environment. It is
addressed to the Organization itself (an internal tracker) or to Main Sequence
support, whose staff then read it. An Organization ticket can be sent to
support later; that can't be taken back.

Read `mainsequence://platform/ontology` when OrganizationEnvironment, Agent,
AgentSession, JobRun or public-UID relationships are not already clear.

## Open A Ticket

Use `ticket.create` with a `title`, a `description` and, when Main Sequence
should read it, `addressed_to` set to `support`. A person names
`organization_environment_uid` and needs
`organization-environments.create_ticket` there. A job run or an Agent opens the
ticket in its own Environment and sends no Environment.

When a job run opens a ticket, its run is attached. When an Agent opens one
while its turn acts for a person (the call carries that person's delegation),
its session is attached; an Agent acting on its own gets no session attached.
Each comes with a log window from the run's or session's start to the moment
the ticket was opened, at most seven days. Write in the description what failed and what you
already tried; the attached run says where.

Whoever opens a ticket owns it. Organization admins and the people it is shared
with read it too; nobody else does. Share it with the access tools
(`access.attach` on resource type `tickets`).

## Severity And First Response

A ticket for support carries a `severity`, sent with `ticket.create` or
`ticket.escalate`:

| Severity | When |
| --- | --- |
| `p1` Critical | Main Sequence is unavailable or a critical capability is blocked, with no workaround |
| `p2` High | A major capability is impaired, affecting several Builders or important work |
| `p3` Normal | A non-critical defect, or a problem with a workaround; the default |
| `p4` Low | Questions, configuration guidance, feature requests and documentation |

Pick the severity from the impact you can see; do not raise it to get a faster
answer. After the ticket is with support, only support changes the severity:
ask for a change in a comment. An Organization ticket has no severity.

Under Enterprise support a ticket gets `first_response_due_at`: 30 minutes for
`p1`, 2 hours for `p2`, 8 hours for `p3`, 24 hours for `p4`, around the clock.
Standard and Business support answer on a best-effort basis and set no
deadline; Business tickets come before Standard ones.
`first_response_at` is when a person from support first replied, and
`first_response_missed` is true when that came after the deadline, or has not
come and the deadline has passed.

## Read And Follow Up

- `ticket.list` lists the tickets you may read, optionally by
  `organization_environment_uid`, `state`, `addressed_to` and `severity`;
  `ordering` `first_response_due_at` lists the soonest deadline first.
- `ticket.get` returns one ticket with its attachments and files.
- `ticket.update` changes the `title`, `description` or `state` (`open`,
  `in_progress`, `resolved`, `closed`).
- `ticket.escalate` sends an Organization ticket to Main Sequence support,
  with a `severity` (`p3` when none is sent).

## Comments

`ticket_comment.create` writes a comment seen by `everyone` (the default), by the
`customer` only, or by `support` only. Customer-only comments are never shown to
Main Sequence support; support-only comments are written by Main Sequence
support and never shown to the Organization. `ticket_comment.list` returns the
comments you may read, each with its author and the `side` it was written from.
Every comment, attachment and file carries its author's name
(`created_by_user_name`, `created_by_agent_name`, and the same for
`attached_by_` and `uploaded_by_`): a person's name always, a workload's or an
Agent's only when you may view it, otherwise `null`.

## Attach Records

`ticket_attachment.create` points the ticket at a record of the ticket's
Organization that you can open now: `deployment-runs`, `resource-releases`,
`job-runs`, `jobs`, `agents`, `agent-sessions`, `github-issues` or `artifacts`,
by its public uid. A deployment run, resource release, job run, Agent or Agent
session may carry `log_start_time`, `log_end_time` (at most seven days apart)
and `log_filters` (`level`, `event`, `request_id`, `trace_id`, `outcome`).

The ticket stores no log text. To read the logs of an attachment, call the
record's own log tool with its window and filters, for example
`job_run.logs` or `resource_release.logs`; those tools apply their own access
and the Organization's log retention, so logs past retention are gone.

An attachment whose record you cannot open shows only its `record_type`, with
`readable` false. `deleted` is true when the record was deleted; the attachment
stays. `ticket_attachment.delete` detaches a record without touching it.

## Files

Files are not sent through MCP. Upload a file through the ticket's file routes:
`POST /api/v1/tickets/{ticket_uid}/files/upload-address/`, send the file to the
returned address, then `POST /api/v1/tickets/{ticket_uid}/files/` with the
`upload_uid` and a `name`. Files are stored in the Organization's own cloud, so
an Organization that has not connected its cloud has tickets without files.
`ticket.get` lists a ticket's files.
