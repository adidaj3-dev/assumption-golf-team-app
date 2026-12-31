"""The coach's Outlook mailbox, through Microsoft Graph.

Needs two permissions from the school's IT department, limited to this one
mailbox: Mail.ReadWrite and Mail.Send. With Mail.Read in place of the first,
everything works except filing answered emails away. RECRUITING.md has the exact request. Until
the four settings below exist, configured() is False and nothing here runs.

It only looks in one folder (OUTLOOK_FOLDER, "Recruiting" unless changed), so
the coach's other email is never read or passed on.
"""
import os
import time
from urllib.parse import quote

import httpx

GRAPH = "https://graph.microsoft.com/v1.0"
SETTINGS = ("MS_TENANT_ID", "MS_CLIENT_ID", "MS_CLIENT_SECRET", "OUTLOOK_MAILBOX")
FIELDS = "id,conversationId,subject,from,replyTo,body,receivedDateTime,hasAttachments,isDraft"

MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_FILES = 6

_token = {"value": None, "expires": 0.0}


class OutlookError(Exception):
    """Something went wrong that the coach should hear about, in plain words."""


class NotAllowed(OutlookError):
    """IT hasn't given the app permission to move email."""


class MaybeSent(OutlookError):
    """Outlook never confirmed, so the email may or may not have gone out."""


def configured() -> bool:
    return all(os.environ.get(name) for name in SETTINGS)


def folder_name() -> str:
    return os.environ.get("OUTLOOK_FOLDER") or "Recruiting"


def done_folder_name() -> str:
    return os.environ.get("OUTLOOK_DONE_FOLDER") or "Recruiting - answered"


def _client() -> httpx.Client:
    return httpx.Client(timeout=30)


def _access_token(client: httpx.Client) -> str:
    if _token["value"] and time.time() < _token["expires"]:
        return _token["value"]
    answer = client.post(
        f"https://login.microsoftonline.com/{quote(os.environ['MS_TENANT_ID'])}/oauth2/v2.0/token",
        data={
            "client_id": os.environ["MS_CLIENT_ID"], "client_secret": os.environ["MS_CLIENT_SECRET"],
            "scope": "https://graph.microsoft.com/.default", "grant_type": "client_credentials",
        },
    )
    if answer.status_code != 200:
        raise OutlookError("Microsoft didn't accept the app's sign-in. The client secret may have expired.")
    data = answer.json()
    _token.update(value=data["access_token"], expires=time.time() + data["expires_in"] - 300)
    return _token["value"]


def _mailbox() -> str:
    return f"{GRAPH}/users/{quote(os.environ['OUTLOOK_MAILBOX'])}"


def _headers(client: httpx.Client) -> dict:
    return {
        "Authorization": f"Bearer {_access_token(client)}",
        # Ids that stay the same when an email is moved to another folder.
        "Prefer": 'IdType="ImmutableId", outlook.body-content-type="text"',
    }


def _get(client: httpx.Client, url: str, **params) -> httpx.Response:
    answer = client.get(url, headers=_headers(client), params=params or None)
    if answer.status_code in (401, 403):
        raise OutlookError("Outlook refused access to the mailbox. Ask IT to check the app's Mail.ReadWrite permission.")
    return answer


def _json(answer: httpx.Response) -> dict:
    if answer.status_code != 200:
        raise OutlookError(f"Outlook answered with an error ({answer.status_code}). It will be tried again.")
    return answer.json()


def _find_folder(client: httpx.Client, name: str) -> str | None:
    wanted = f"displayName eq '{name.replace(chr(39), chr(39) * 2)}'"
    for place in ("mailFolders", "mailFolders/inbox/childFolders"):
        found = _json(_get(client, f"{_mailbox()}/{place}", **{"$filter": wanted}))["value"]
        if found:
            return found[0]["id"]
    return None


def _folder_id(client: httpx.Client) -> str:
    name = folder_name()
    found = "inbox" if name.lower() == "inbox" else _find_folder(client, name)
    if found:
        return found
    raise OutlookError(f'There is no folder called "{name}" in Outlook yet. Make one and it will be picked up.')


def _address(person: dict) -> str:
    return ((person or {}).get("emailAddress") or {}).get("address") or ""


def _message(m: dict) -> dict:
    sender = (m.get("from") or {}).get("emailAddress") or {}
    return {
        "outlook_id": m["id"],
        "conversation_id": m.get("conversationId"),
        "from_name": sender.get("name"),
        "from_email": (sender.get("address") or "").lower() or None,
        # Outlook answers to Reply-To when an email has one, so show the coach that address.
        "reply_to": ", ".join(filter(None, map(_address, m.get("replyTo") or []))) or sender.get("address"),
        "subject": m.get("subject"),
        "body": (m.get("body") or {}).get("content") or "",
        "sent_at": m["receivedDateTime"],
        "has_files": bool(m.get("hasAttachments")),
    }


def new_messages(cursor: str | None) -> tuple[list, str]:
    """Emails that reached the folder since `cursor`, and the next cursor."""
    with _client() as client:
        params = {}
        if not cursor:
            params = {"$select": FIELDS}
            if os.environ.get("OUTLOOK_SINCE"):  # e.g. 2027-01-01T00:00:00Z
                params["$filter"] = f"receivedDateTime ge {os.environ['OUTLOOK_SINCE']}"
        url, found = cursor or f"{_mailbox()}/mailFolders/{_folder_id(client)}/messages/delta", []
        while True:
            if not url.startswith(GRAPH):
                raise OutlookError("Outlook sent back an address that isn't Microsoft's. Nothing was read.")
            answer = _get(client, url, **params)
            if answer.status_code == 410 and cursor:  # the cursor is too old: start over
                return new_messages(None)
            page, params = _json(answer), {}
            # A change to an email that isn't new comes back with only some of its fields.
            found += [_message(m) for m in page["value"]
                      if "@removed" not in m and not m.get("isDraft") and m.get("receivedDateTime") and "body" in m]
            if "@odata.deltaLink" in page:
                return found, page["@odata.deltaLink"]
            url = page["@odata.nextLink"]


def attachments(outlook_id: str) -> tuple[list, list]:
    """The files on an email as (name, type, bytes), and the names of any
    that were left out for being too big or too many."""
    files, skipped = [], []
    with _client() as client:
        base = f"{_mailbox()}/messages/{quote(outlook_id)}/attachments"
        listed = _json(_get(client, base, **{"$select": "id,name,contentType,size,isInline"}))["value"]
        for a in listed:
            if a.get("isInline"):  # logos in a signature
                continue
            if a["size"] > MAX_FILE_BYTES or len(files) == MAX_FILES:
                skipped.append(a["name"])
                continue
            answer = _get(client, f"{base}/{quote(a['id'])}/$value")
            if answer.status_code != 200:
                skipped.append(a["name"])
                continue
            files.append((a["name"], a.get("contentType") or "", answer.content))
    return files, skipped


def file_away(outlook_ids: list) -> list:
    """Moves answered emails out of the way, into a folder of their own. Nothing
    is deleted, so any of them can be dragged back. Returns the ones that are
    dealt with; the rest can be tried again."""
    if not outlook_ids:
        return []
    done = []
    with _client() as client:
        folder = _find_folder(client, done_folder_name())
        if not folder:
            answer = _post(client, f"{_mailbox()}/mailFolders", {"displayName": done_folder_name()})
            if answer.status_code != 201:
                raise OutlookError(f"Outlook wouldn't make a folder for answered emails ({answer.status_code}).")
            folder = answer.json()["id"]
        for outlook_id in outlook_ids:
            answer = _post(client, f"{_mailbox()}/messages/{quote(outlook_id)}/move", {"destinationId": folder})
            if answer.status_code in (201, 404):  # 404: the coach already moved or deleted it for good
                done.append(outlook_id)
    return done


def _post(client: httpx.Client, url: str, body: dict) -> httpx.Response:
    answer = client.post(url, headers=_headers(client), json=body)
    if answer.status_code in (401, 403):
        raise NotAllowed("Answered emails stay in your Recruiting folder, because IT hasn't allowed the app to move "
                         "email. Ask them for Mail.ReadWrite in place of Mail.Read.")
    return answer


def reply(outlook_id: str, text: str):
    """Sends a reply in the same conversation. Only the coach's Send button
    calls this. MaybeSent means don't try again without looking first."""
    with _client() as client:
        try:
            headers = _headers(client)
        except httpx.HTTPError:
            raise OutlookError("Couldn't reach Microsoft. Nothing was sent.")
        try:
            answer = client.post(
                f"{_mailbox()}/messages/{quote(outlook_id)}/reply", headers=headers,
                json={"message": {"body": {"contentType": "Text", "content": text}}},
            )
        except httpx.HTTPError:
            raise MaybeSent("Outlook didn't confirm the email.")
    if answer.status_code == 202:
        return
    if answer.status_code >= 500:
        raise MaybeSent("Outlook didn't confirm the email.")
    if answer.status_code in (401, 403):
        raise OutlookError("Outlook refused to send. Ask IT to check the app's Mail.Send permission. Nothing was sent.")
    raise OutlookError(f"Outlook wouldn't send this ({answer.status_code}). Nothing was sent.")
