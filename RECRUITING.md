# Recruiting assistant

It reads recruiting emails, keeps the list of recruits, and drafts replies. The coach approves every reply.

## Turn it on

Steps 1 and 2 are enough to use it by hand: paste in an email or add a recruit, type the facts, and your rules and a
plain reply do the rest. Step 3 adds the AI. Step 4 needs IT.

1. **Database.** In Supabase, open the SQL Editor, paste in all of
   `backend/migrations/2026-12-30_recruiting.sql`, and press Run. Then do the same with
   `backend/migrations/2026-12-31_recruiting_ai.sql`. Every line at the end should say true.
2. **Your rules.** In the app, open **Recruiting > My rules** and replace the made-up standards. They are saved in the
   database and not in this code, because this repository is public.
3. **AI.** See "Connect an AI" below. Never put a key in a file here.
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
| `OUTLOOK_DONE_FOLDER` | Optional. Where answered emails go, if it isn't `Recruiting - answered` |

## Connect an AI

Every AI feature in the app goes through `backend/ai.py`, so this is set once. On Railway, open the backend service, then
**Variables**.

**Your own Claude account.** Make a key at <https://platform.claude.com>, set a monthly spending limit there too, and
add the key as `ANTHROPIC_API_KEY`. That is all.

**The school's AI.** If it is Claude, ask for a key and add it as above. If they give you an address with it, add that as
`ANTHROPIC_BASE_URL`. If it is OpenAI, Azure OpenAI, or another service that says it is "OpenAI compatible", add these:

| Variable | What it is |
|---|---|
| `AI_PROVIDER` | `openai` |
| `AI_BASE_URL` | The address from the school. For Azure: `https://THEIR-NAME.openai.azure.com/openai/v1` |
| `AI_API_KEY` | The key from the school |
| `AI_MODEL_READ`, `AI_MODEL_WRITE`, `AI_MODEL_THINK` | The model for each kind of work: a cheap one to read emails, a better one to write replies, the best one for weekly advice. They can all be the same |
| `AI_PRICE_READ`, `AI_PRICE_WRITE`, `AI_PRICE_THINK` | What each costs, in dollars per million tokens in and out, such as `2/10`. Use `0/0` if the school pays |

The online check of results works only with Claude, and is skipped with the others. The OpenAI connection is written from
the published format and has not been tried against a real account yet.

**The monthly limit.** All AI work together stops at $25 a month, or whatever `AI_MONTHLY_CAP` says. Each call's cost is
worked out from the prices above and saved. A call that could go past the limit isn't made. The company's bill is the
final word, so set the limit in their account as well. **Recruiting > Setup** shows what has been used.

## What to ask IT for

> An app registration in Entra ID with the Microsoft Graph **application** permissions **Mail.ReadWrite** and **Mail.Send**,
> limited to one mailbox (mine) with role based access control for applications in Exchange Online. Please don't also
> grant the same permissions tenant-wide in Entra ID, because the two add together and that would undo the limit. The
> app moves an email to another folder once I have answered it. It never deletes one. It sends the text of recruiting
> emails to an AI service to be read, and stores recruit details in our Supabase database. Please tell me if either needs
> a review first. Does the school already pay for an AI API that I could use for this, and which one is it?

If they allow only Mail.Read, everything works except moving answered emails.

Microsoft's instructions: <https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac>

## What happens to an email

Every 5 minutes the server looks in the folder. For each new email:

1. The AI reads it, with any PDF, Word, text or picture attachments, and pulls out the facts.
2. The facts go on the recruit's record. Facts the coach typed are never overwritten.
3. Plain code compares the facts with the coach's rules. The AI doesn't decide who meets the standard.
4. Only for a recruit who meets the rules, the AI searches public web pages for the results they gave, because searching
   costs the most. For anyone else there is a button. A match counts only if the page was really in the search results and
   something besides the name matches. Clippd's Scoreboard is never read, because its terms don't allow it.
5. The AI drafts a reply. Words that could sound like a promise are pointed out.
6. It waits for the coach. Replies to people below the standard wait together under **Easy let-downs**, where they can be
   read and sent as a group. An email with anything odd in it, or a reply that sounds like a promise, is left out of the
   group.
7. Once answered, the email moves to a folder called `Recruiting - answered`. Nothing is deleted. The recruit's record
   stays, so if they write again with better scores you are told.

With no AI connected, emails wait under **Emails to enter** for the coach to type in the facts. The rest is the same.

No reply is drafted for someone enrolled at another college, because NCAA transfer rules come first. Email that isn't
about recruiting is skipped, and only its sender and subject are kept.

## Limits

- It reads at most 60 emails a day, so a flood can't run up a bill (`MAX_READS_A_DAY` in `backend/recruiting.py`).
- It doesn't see replies you send straight from Outlook.
- Attachments stay in Outlook. Only their names and the facts from them are kept.
- An email about several recruits at once is left for you to read.
- Deleting a recruit here removes their record and emails from the app, and leaves Outlook alone.
