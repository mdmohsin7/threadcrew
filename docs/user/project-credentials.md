# Project credentials

Give each project's agents the logins they need, such as the AWS account that project uses. Everything is stored encrypted, and a project only gets what you turn on for it.

## Save credentials for a project

1. Open **Settings → Projects** and choose the project.
2. Under **Credentials**, click **Add** and give them a name, such as the client or service.
3. Enter each variable your code expects and its value. To add many at once, paste a `.env` file into a variable field.

T3 Code turns them on for this project.

### AWS accounts

Click **Fill in AWS names**, then enter the access key ID, secret access key and region. After you save, T3 Code shows the number of the AWS account the key signs in to, so you can see that it is the right one. Click **Check** to test it again. This needs the AWS CLI on the server.

Use an access key of an IAM user made for agents. A browser sign-in (`aws sso login`) runs out and cannot be saved here.

## Use one login in several projects

Saved credentials appear in every project on the same server. Turn them on wherever you need them. Editing or removing one affects every project that uses it.

Agents get changes from their next message. If two credentials that are turned on set the same variable, such as two AWS accounts, agents do not start until you turn one off.

## What agents do not get

T3 Code never hands over variables that would change the agent itself, such as `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`. The list shows which ones it held back. If your app needs one, run the app with `creds run`:

```sh
creds run client-a -- npm start
```

Terminals do not get a project's credentials either. Use `creds run` there too.

> Agents can read the credentials you turn on, and so can anyone who can start agents on that server. Give agents their own AWS users rather than your personal login.

## Set up a server

The Credentials section appears when the server has your team's encrypted credentials repository in `~/credentials`, with its `creds` command. Set `THREADCREW_CREDENTIALS_DIR` if it is somewhere else. Machines that use the same repository share the same saved credentials, but each one keeps its own choice of what a project uses.

Manage credentials in the web and desktop apps. The mobile apps do not show them, but agents you start from a phone still get them.
