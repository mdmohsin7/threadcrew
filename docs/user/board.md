# Plan work on a shared board

On a [shared team server with full access](./team-sharing.md#give-the-whole-team-full-access), **Board** in the sidebar shows your team's GitHub project board: what is next, what is being built, what waits for review and what is done. It is the same board as on GitHub, so changes made there by people or agents show up here within a minute.

- **Move a card:** drag it, or choose a column from its menu. The order in a column is the order of priority.
- **Add a card:** choose **+** on a column, then paste the link of a GitHub issue or pull request, or type a title. A title makes a note that lives only on the board, so an idea does not need an issue.
- **Create an issue:** choose **New issue**, then give it a title, a repository and a column. T3 Code creates it on GitHub and adds its card.
- **Take a card off:** the issue or pull request stays as it is. You can restore the card from the archive on GitHub.
- **Start a thread:** choose the pencil on a card, then the project if you have several. The message is filled in from the card, and you can change it before you send it. The thread appears on the card once you do.
- **See who is on it:** a card lists the threads linked to its issue or pull request, with what each is doing now. Select one to open it. A thread links itself when its agent opens the pull request or links the issue. For any other thread, choose **Link a thread** from the card's menu. Notes have nothing to link to.

Cards that arrive without a column wait under **Not sorted** until someone places them.

Changes you make here appear on GitHub under the server's GitHub login, not your own.

## Connect a board

1. Create a [GitHub project](https://docs.github.com/en/issues/planning-and-tracking-with-projects) in your organization. The options of its **Status** field are the columns.
2. On the server, sign in to GitHub with access to projects: `gh auth refresh -s project`.
3. Add the board's address to the team configuration and restart: `"board": "https://github.com/orgs/acme/projects/1"`.

To keep the board tidy, open **Workflows** on the GitHub project. Turn on **Item closed** and **Pull request merged** so finished work moves to your last column, and turn off **Auto-add sub-issues to project** if agents split work into many small issues.
