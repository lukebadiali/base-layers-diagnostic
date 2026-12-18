# Admin guide: the client knowledge agent

This guide is for BeDeveloped staff. It covers the "Client knowledge agent" section of the Admin page and the Agent tab.

## What the agent does

- It answers questions about one client from that client's delivered material only.
- It never mixes clients. Each answer comes from one client's uploads, or from the internal workspace.
- The latest material wins. Older versions are kept, but the agent uses them only when someone asks what changed.

## Who can do what

- **Staff** can upload, see what the agent knows, see history, read the tag library and read the usage report.
- **Admins** can also edit records, manage tags, archive and restore a client, and change the weekly email.

## Upload a Session Capture Form

1. Open Admin and go to "Client knowledge agent".
2. Choose the client in the Client list.
3. Under "What are you uploading?", choose **Session Capture Form**.
4. Choose one or more forms. They must be Word .docx files under 5 MB.
5. Select **Upload**.

Each form takes up to a minute. You can carry on working. A message tells you when each form is live or if it failed. The "Upload jobs" table shows progress. Select **Retry** on a failed upload to try again.

The client name on the form must match the client you chose. If it does not, the upload stops. This keeps material out of the wrong client.

## Upload another document

Use this for anything that is not a Session Capture Form, such as a pillar document, a review or a delivery framework.

1. Choose the client.
2. Choose **Other document**.
3. Choose one file: .docx, .pdf, .txt or .md, under 5 MB.
4. Type a **title**. This is required.
5. Choose a **pillar** if the document is about one pillar. Leave it as "No pillar" if not.
6. Select **Upload**.

## Upload a client playbook

Use this for the client's BeDeveloped playbook: one document that covers the review and the pillars. Upload the new version each month.

1. Choose the client.
2. Choose **Client playbook**.
3. Choose one file: .docx, .pdf, .txt or .md, under 5 MB.
4. Select **Upload playbook**.

The agent splits the playbook on its pillar headings, such as "Pillar 1: Strategy, ICP and Market Positioning". The text before the first pillar, and a closing "Roadmap" section, become the overview. Each part is tagged on its own and shows in "What the agent knows" as "Playbook: Pillar 1: ...". Next month's playbook replaces each part. The earlier version stays in History. A playbook takes a few minutes to read.

## The replace-by-name rule

- **Forms:** there is one record per client per pillar. A new form for the same pillar replaces the old one.
- **Documents:** a document with the same title for the same client replaces the earlier one. Use a new title to keep both as separate records.
- Nothing is lost. The earlier version stays in History and the agent can still describe what changed.

## What the agent knows

This table shows, for the chosen client, the live form for each pillar and every live document. Select **History** on a row to see every version: when it was uploaded, from which file, by whom, and when it was replaced.

## Edit a record

Admins can select **Edit** on a row to change:

- the record's title
- the values of any custom tags (separate values with commas)

Select **Save**. The agent re-reads the changed passages, so the change shows in answers straight away.

## Tags

The tag library lists every tag the agent uses to label material.

- **Built-in tags** come from the agreed list. They cannot be changed here.
- **Custom tags** are added by admins. Give each a short name and a clear description. The description tells the AI what to look for.
- **Retire** a custom tag to stop using it on new uploads. **Reactivate** it to use it again.

A new or changed tag applies to material uploaded or edited after the change. Earlier records keep their old tags until you upload them again or edit them.

## Archive and restore

When an engagement ends, an admin selects **Archive knowledge** and confirms. The client's agent then answers nothing and new uploads are blocked. Earlier versions are archived too.

Select **Restore knowledge** to switch it back on. Every record returns to how it was, including its history.

## Internal workspace

"BeDeveloped (internal)" is a workspace for our own delivery material, such as frameworks and playbooks. To upload to it, choose it in the Client list like any client. To ask it, say "internal", "our playbook", "our delivery framework" or "our process" in your question.

- Only staff can upload to it or ask it.
- Clients can never see it.
- It is not included when you ask across all clients.

## The Agent tab

There is nothing to choose. Type your question in plain words and the agent works out which client you mean.

- **One client:** name it. For example, "What did Octopus agree on their ideal customer?"
- **Several clients:** name them. For example, "Compare Fosway and Inspiros on pricing."
- **All clients:** name none. For example, "Which clients still have decisions pending?"
- **Follow-ups** stay on the same client. "And who owns that?" carries on from the last answer.
- A line above each answer says what the agent looked at, such as "Looked at: Octopus Consulting", "Compared: Fosway, Inspiros", "Across all clients" or "BeDeveloped internal". If it looked at the wrong client, ask again and name the client in full.
- Answers start short: a direct answer first, then a few points if they help. Select **Medium** or **Large** above an answer to see more detail; **Large** gives close to everything the material says on the question. To narrow a question, say the pillar or session in it.
- You see which sessions each answer drew on, under **Sources**. Clients will not.
- Select **New conversation** to start again. The floating agent button on other pages opens the same conversation.

## Usage report

Under "Agent usage report", choose a period and select **Create report**. It shows who asks, how often, what the agent could not answer, and which clients are not using it. Both tables download as CSV.

## Weekly email

Each Monday at 08:00 the system saves a report for the previous seven days. It appears under "Past weekly reports". Select **Open** to read it.

Admins can switch on the weekly email and list up to 20 recipients. The email lists clients not using the agent, heavy users, top questions and totals, with a link to the Admin page.

## When something goes wrong

- **"The form is for a different client":** check the client name on the form, or choose the right client.
- **"Uploads are blocked":** the client is archived. Restore it first.
- **The answer is out of date:** check History. Upload the newer form or document if it is missing.
