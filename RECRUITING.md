# Recruiting assistant

It reads recruiting emails, keeps the list of recruits, and drafts replies. The coach approves every reply.

## Turn it on

It does nothing until these are done. Steps 1 to 3 let you use it with sample and pasted emails. Step 4 needs IT.

1. **Database.** In Supabase, open the SQL Editor, paste in all of
   `backend/migrations/2026-12-30_recruiting.sql`, and press Run. Every line at the end should say true.
2. **Claude key.** Make an API key at <https://platform.claude.com>, and set a monthly spending limit there. On
   Railway, open the backend service, then **Variables**, and add it as `ANTHROPIC_API_KEY`. Never put it in a file here.
3. **Your rules.** In the app, open **Recruiting > My rules** and replace the made-up standards. They are saved in the
   database and not in this code, because this repository is public.
4. **Outlook.** Once IT answers, make a folder called `Recruiting` in Outlook, with a rule that moves recruiting email
   into it. Then add these on Railway:

| Variable | What it is |
|---|---|
| `MS_TENANT_ID` | Assumption's Microsoft tenant id, from IT |
| `MS_CLIENT_ID` | The app registration's id, from IT |
| `MS_CLIENT_SECRET` | Its secret, from IT. It expires, so note the date |
| `OUTLOOK_MAILBOX` | The coach's email address |
| `OUTLOOK_FOLDER` | Optional. The folder to watch, if it isn't `Recruiting` |
| `OUTLOOK_SINCE` | Optional. Skip email from before this, such as `2027-01-01T00:00:00Z` |
| `RECRUITING_MODEL` | Optional. A different Claude model |

## What to ask IT for

> An app registration in Entra ID with the Microsoft Graph **application** permissions **Mail.Read** and **Mail.Send**,
> limited to one mailbox (mine) with role based access control for applications in Exchange Online. Please don't also
> grant the same permissions tenant-wide in Entra ID, because the two add together and that would undo the limit. The
> app sends the text of recruiting emails to Anthropic's Claude API to be read, and stores recruit details in our
> Supabase database. Please tell me if either needs a review first.

Microsoft's instructions: <https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac>

## What happens to an email

Every 5 minutes the server looks in the folder. For each new email:

1. Claude reads it, with any PDF, Word, text or picture attachments, and pulls out the facts.
2. The facts go on the recruit's record. Facts the coach typed are never overwritten.
3. Plain code compares the facts with the coach's rules. The AI doesn't decide who meets the standard.
4. Claude searches public web pages for the results they gave. A match counts only if the page was really in the search
   results. Clippd's Scoreboard is never read, because its terms don't allow it.
5. Claude drafts a reply. Words that could sound like a promise are pointed out.
6. It waits for the coach.

No reply is drafted for someone enrolled at another college, because NCAA transfer rules come first. Email that isn't
about recruiting is skipped, and only its sender and subject are kept.

## Limits

- It reads at most 60 emails a day, so a flood can't run up a bill (`MAX_READS_A_DAY` in `backend/recruiting.py`).
- It doesn't see replies you send straight from Outlook.
- Attachments stay in Outlook. Only their names and the facts from them are kept.
- An email about several recruits at once is left for you to read.
- Deleting a recruit here removes their record and emails from the app, and leaves Outlook alone.
