# Send for review

**Send for review** turns your changes into a pull request. You don't need to know Git.

Click it in the **Changes** tab, or type `/review`.

![The dialog lists the changed file, with a title, a note and an Open pull request button](/shots/send-review.webp)

1. Check the files. Each one shows its diff.
2. Give it a title, and a note if you like.
3. Click **Open pull request**.

## What it does

- It puts only these changes on a new branch, started from the latest main branch.
- Your own branch and other edits stay as they are. Nothing is force-pushed.
- Changes your team can't write to the code are listed as requests for a developer. If there are only requests, it opens a GitHub issue instead.

Files you also edited yourself are marked and left unticked. Ticking one includes the whole file.

## What you need

- A Git repository with a remote you can push to.
- The [GitHub CLI](https://cli.github.com) (`gh`), signed in. Without it, you get a link to open the pull request yourself.

## If it isn't sent

| Message | What to do |
| --- | --- |
| Main changed the same lines | Pull, check the page, and send again |
| The file seems to contain a key or password | Take it out of the file first |
| A file changed while you were reviewing | Look at the new diff and tick it again |

## Make review required

A repository admin does this once:

1. In GitHub, open **Settings → Branches**, and protect the main branch. Turn on **Require a pull request before merging** and **Require review from Code Owners**.
2. Add `.github/CODEOWNERS`, with your own team names:

```
*                      @acme/developers
.point-edit/design/    @acme/design @acme/developers
src/theme.css          @acme/design @acme/developers
```
