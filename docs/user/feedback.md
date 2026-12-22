# Collect feedback and turn it into work

On a [shared team server with full access](./team-sharing.md#give-the-whole-team-full-access), **Feedback** in the sidebar is one place for what customers and colleagues report. Messages arrive by themselves from the sources you connect, and each one is sorted when it comes in.

Not everything goes to an agent:

- **Clear bugs and feature requests** are picked up automatically. An agent looks into the project and writes a plan. The plan then waits in [Needs you](./thread-sidebar.md#see-everything-that-needs-you) and nothing changes until someone approves it.
- **Repeats** of something already picked up point to the thread that is on it.
- **Questions, praise and vague reports** stay under **New** for a person. Choose **Pick up** to start an agent anyway, or **Dismiss**.
- **Spam** goes to **Dismissed**. Choose **Move to new** if that was wrong.

Select a title to read the original message.

## Add a source

Choose **Sources → Add a source**, name it, and choose **Create link**. The link is shown once. Anyone who has it can send feedback, so treat it like a password. If it leaks, choose **New link** and the old one stops working.

Pick a project if everything from the source is about one, or leave **Decide per message**. Turn off **Pick up bugs and requests automatically** to decide yourself each time.

The app that sends the feedback must be able to reach your server, so create the link while you use the server's public address.

### Send feedback to it

Any website form, dashboard, automation tool or app that can send a `POST` request works:

```sh
curl "$FEEDBACK_LINK" --json '{"id": "42", "from": "ann@example.com", "subject": "Order page", "text": "The total shows NaN."}'
```

Only `text` or `subject` is needed. Sending the same `id` again adds nothing. Other shapes work too: a request without these fields is read as it is.

Send it from your app's server, not from the page itself, or visitors can see the link.

## Before you open it to the public

Anyone who can send feedback can put words in front of an agent. Agents started from feedback run in supervised mode, so they ask before running commands or changing files, whatever the project's default is. Read what they ask for, and read the plan before you approve it.

Sorting uses the server's [text generation model](./text-generation.md). A server sorts up to 300 messages and picks up 20 a day by itself. The rest wait under **New**.
