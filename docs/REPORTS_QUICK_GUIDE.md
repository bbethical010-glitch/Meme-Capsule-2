# How reports work in Meme Capsule

**A report asks a moderator to review a meme.** The app hides the meme on the reporting device straight away. A moderator then decides whether to change what other people can see.

| What do you want to do? | Where to start |
| --- | --- |
| Flag a meme or check whether your report went through | [Report a meme in the app](#report-a-meme-in-the-app) |
| Find an older complaint or understand the numbers | [Find a case in the Report Desk](#find-a-case-in-the-report-desk) |
| Review a meme and decide what to do | [Review a case](#review-a-case) and [Choose an action](#choose-an-action) |
| Understand two complaints about one meme | [Work through an example](#work-through-an-example) |
| Clear private details or check a file deletion | [Privacy and cleanup](#privacy-and-cleanup) |
| Find missing buttons or handle an error | [Troubleshooting](#troubleshooting) |

## Report a meme in the app

Open the meme's **⋮** menu, tap **Report**, select the reason that best describes the problem and tap **Submit Report**. You can add a comment of up to 300 characters. Point out the part that needs attention, such as a line in the caption or the time something happens in a video. Leave out personal contact details.

| Choose this reason | When to use it |
| --- | --- |
| **Offensive Author / Username** | The name or handle shown with the meme is offensive, even if the image itself is fine. |
| **Hate Speech / Harassment** | The meme attacks a person or group, uses slurs or encourages harassment. |
| **Inappropriate / NSFW Content** | The meme contains adult or graphic material. NSFW means “not safe for work.” |
| **Violent or Dangerous Content** | The meme promotes violence, self-harm or dangerous acts. |
| **Other Violation** | The issue falls outside these categories, such as spam or a copyright concern. Explain it in the comment. |

### Did the report go through?

The app hides the item locally and removes it from Favorites if you saved it. Sending the complaint is a separate step. On app versions with delivery tracking, watch for these messages.

| Message | What it means |
| --- | --- |
| **Hidden. Report queued.** | Your phone saved the report and will try to send it. The moderator may not have it yet. |
| **Report sent** | Meme Capsule received the report. It still needs review. |
| **Already reported** | A matching complaint is on file. Its original comment and status stay the same. |
| **Hidden. Report not sent.** | The app hid the meme but couldn't queue the complaint. |
| **Report not sent. Retries stopped.** | The app stopped trying without confirming delivery. |
| **Could not save locally. Report not sent.** | The app couldn't save the local change. Check your device storage before trying again. |

Older versions may show **Report filed. Content blocked.** even if delivery failed. That message alone doesn't confirm receipt.

**If you're offline**, reopen the app when you're connected. Versions with automatic retries save the report and comment on the device and try again while the app is open. They make up to eight attempts over a maximum of 24 hours. The phone can hold up to 20 waiting reports.

**If you change your mind**, open **Settings → Privacy** in the app. These controls do different things.

- **Pending Reports → Cancel Retries** stops future attempts for all waiting reports on this device. A report already sent or on its way may still reach a moderator.
- **Unblock Reported Memes → Unblock All** clears the device's list of hidden memes. They can appear again if still available. This doesn't withdraw complaints or put items back in Favorites.

### What counts as a repeat report?

If you report the same meme for the same reason twice from one device within 24 hours, it counts once. Changing the comment won't replace the first comment or reopen a closed report. Another device or a different reason can create a separate report. Meme Capsule accepts up to 10 new reports per device in any one-hour period.

**“Pending” has two meanings.** On the phone, a pending report is waiting for confirmation that it arrived. In the Report Desk, a pending report has arrived and is waiting for a decision.

## Find a case in the Report Desk

Open **Reports / Moderation** in the admin dashboard, enter your admin token and select **Open Desk**. Use **Refresh** inside the desk to check for new reports. Reloading the browser or leaving the desk idle for 15 minutes locks it. Select **Log out** when finished.

A **report** is one complaint with its own number, reason, comment and status. A **case** brings together reports linked to the same meme. One case can have several open and closed reports.

### Choose a view

| View | What you'll find |
| --- | --- |
| **Cases by meme** | The starting view groups pending complaints by meme. Each card shows the reasons, dates, number of reports and number of devices. A report without a linked meme ID appears separately. |
| **Individual reports** | One card per complaint. Use this when you know a report number or want to read individual comments. |
| **Quarantined** | One entry per temporarily hidden meme. Return here to reconsider a hold, even after closing a complaint. |
| **Redaction review** | Closed reports eligible for permanent removal of submitted details. |
| **Storage cleanup** | Unfinished file deletions, including the last error and how many attempts have been made. |

### Read the counts and filters

- **All Reports**, **Pending**, **Resolved** and **Dismissed** are clickable filters. Their totals count matching complaints across pages. Three complaints about one meme can give you a pending count of three and just one case card.
- **Oldest pending** shows when the longest-waiting complaint arrived. The 24-hour and 7-day groups overlap. A report waiting eight days appears in both, so don't add the counts together.
- **Search** accepts a title, meme ID, report number such as `#53`, author, source or words from a complaint. Combine it with a reason and status. Device IDs are excluded from general search.
- **Most devices** puts cases reported by more distinct devices first. Ties use the number of reports, then the latest report time. A device count is a clue for prioritising review. It can't tell you how many different people reported the meme or whether the complaint is valid.
- **Oldest first** helps clear a backlog. **Newest first** brings recent reports to the top. Use **Previous** and **Next** to move through results, then **Refresh** to include new arrivals.

## Review a case

1. Select **Review case**. The desk opens all linked reports, including closed ones and reasons outside your original filter. **Back to cases** returns to your previous filters and page.
2. **Check the media.** Click an image to enlarge it and press Escape to close it. Use the video controls to review a clip. **Copy URL** copies the media link. The preview comes from Meme Capsule's current record for that meme, so compare it with the complaint before acting.
3. **Read each card.** Check the report number, date, reason and reporter's comment. **Author** refers to the meme's credited author. **Device** shows only the end of a device identifier. Neither field identifies the reporter by name.
4. **Open History** to see up to 100 recent decisions for the report and linked meme. Each entry shows the action, report number, time, status change and any note. A system entry can mean another report triggered the change. The shared admin login identifies the role, so you won't see an individual moderator's name.
5. **Add an optional note** of up to 500 characters under the relevant report. It saves with your next decision. Write what you checked and why, such as “Reviewed the full clip. The caption quotes the comment to criticise it.” Notes stay in the decision history even after personal details are cleared.

## Choose an action

| Your goal | Action | What else needs attention? |
| --- | --- | --- |
| Finish reviewing one complaint | **Resolve** or **Dismiss** | Other complaints and any quarantine stay as they are. |
| Investigate before making a final decision | **Quarantine** | Come back to the meme in **Quarantined**. |
| Allow a hidden meme back into feeds | **Restore** | Check whether it still has an adult-content restriction. |
| Keep adult content out of the default feed | **Mark NSFW** | Review any other pending complaints separately. |
| Take the meme out of the collection | **Permanently Remove** or **Blacklist + Remove** | Check whether the file still needs cleanup. |

### Close or reopen a complaint

These buttons affect only the selected report. They leave the meme's visibility, any quarantine and other complaints unchanged.

| Button | When to choose it | Result |
| --- | --- | --- |
| **Resolve** | You have addressed the issue, perhaps by correcting the caption elsewhere. | The report moves to **Resolved**. |
| **Dismiss** | After review, you believe the complaint needs no action. | The report moves to **Dismissed**. |
| **Reopen** | You closed the complaint by mistake or new information needs review. | The report returns to **Pending**. This cannot recover a deleted meme or erased details. |

### Temporarily hide or restrict a meme

**Quarantine** hides the meme from public feeds while you investigate, including feeds that allow adult content. It keeps the file, existing review decisions and report statuses intact. Previously downloaded copies and direct file links may still work.

**Restore** lifts the quarantine. The usual approval and content settings determine who can see the meme again. If you dismiss every complaint about a quarantined meme, you still need to select **Restore** to lift the hold.

**Mark NSFW** appears on reports filed under the NSFW category. It keeps the meme in the collection, excludes it from the default feed and resolves the selected report. Other pending complaints still need review. A quarantine remains in effect until you lift it.

For example, if you quarantine a meme and later decide it's suitable for adults, use **Mark NSFW** on the relevant complaint. Then choose **Restore** if you want eligible viewers to see it again. Restoring it keeps the NSFW restriction.

### Remove a meme permanently

| Option | What happens to future uploads? |
| --- | --- |
| **Permanently Remove** | Removes the current meme without adding a separate ban on future uploads. |
| **Blacklist + Remove** | Also records the meme's ID and, when available, its file fingerprint. This lets the upload check reject the exact same file even if renamed. A cropped or edited copy may have a different fingerprint. |

Both options resolve the selected report and all other pending reports linked to the meme. The reports and decision history remain available.

1. Select the removal option under the report that prompted the decision.
2. In **Review before removal**, wait for the current image or video to load. Check it again. For media hosted elsewhere, only the Meme Capsule listing can be removed.
3. Choose **Cancel** if the content is wrong or unclear. Otherwise confirm the removal. **Neither removal option can be undone.**
4. Read the result. If the desk says cleanup is unfinished, check **Storage cleanup**. The listing may already be gone while the file still awaits deletion.

## Work through an example

Suppose one meme has two pending complaints. **#53** alleges harassment and **#32** says the meme is a repeat.

1. Open **Review case** and read both comments. If you need time to investigate a possible threat, choose **Quarantine**. Both reports remain pending.
2. Suppose the image turns out to be a harmless conversation. Add a short explanation under **#53** and choose **Dismiss**. **#32** stays pending and the meme stays hidden.
3. Check whether the meme is a duplicate. If the user simply saw the same meme twice and you find no issue with the content, dismiss **#32** and select **Restore** to lift the hold.

**Another possible outcome** — If you confirm the meme should be removed while reviewing **#32**, start the removal from **#32** and check the preview. The desk resolves **#32** and any other pending complaints. **#53** keeps its earlier dismissal.

## Privacy and cleanup

### Redaction review

Redaction means permanently clearing submitted details while keeping a record of the decision. A report qualifies when it's resolved or dismissed, at least 24 hours have passed since both submission and the last update, and the meme isn't quarantined.

Open **Redaction review**, check the report number and **History**, then select **Redact metadata** and confirm one report at a time.

- **Cleared** — the submitted link, title, author, source, device ID, comment and any older note stored directly on the report.
- **Kept** — the report number, link to the meme, category, status, dates and decision history, including decision notes. The current meme preview may still appear.

This leaves other reports untouched. Reopening the report cannot bring back erased details.

### Storage cleanup

Removing a listing and deleting its stored file can finish at different times. The **Storage cleanup** view lists unfinished work by receipt number. Check the linked report, last error and attempt count before acting.

- **Pending** means the file is waiting for another attempt. After a temporary failure, automatic retries are scheduled with waits of 1, 2, 4 and 8 hours. The fifth failed attempt blocks further automatic retries.
- **Running** means an attempt is underway. Refresh later to check the result.
- **Blocked** means cleanup needs review. The file may have changed, another meme may still use it, or repeated attempts may have failed.

After the problem is resolved, choose **Retry cleanup** and confirm. This can delete the stored file if the checks pass. Completed items disappear from the list.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| **Read-only** and no action buttons | The desk couldn't verify that it can safely record decisions. Use **Refresh**. If the banner persists, ask the administrator to check the connected database and the on-screen migration warning. |
| **No verified preview** or only report buttons | The report may be unlinked or the meme may already be gone. Check the ID and **History** before deciding how to close the complaint. |
| The report or preview changed | Refresh, reopen the case and review the latest version. Another moderator may already have acted. |
| Removal stays blocked | The desk may be unable to verify the file, or an earlier judge decision may protect the record. Ask the administrator to investigate before trying again. |
| A report seems to have disappeared | Switch to **Individual reports**, choose **All Reports**, clear filters and search by report number. Check **History** for an automatic resolution. |
