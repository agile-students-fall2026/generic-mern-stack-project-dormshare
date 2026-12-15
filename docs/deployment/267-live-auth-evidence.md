# Live authentication verification (#267)

Follow-up verification by Sherry uses Omer's merged smoke-check script and
instructions from [PR #279](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/279). The implementation remains Omer's contribution.

## Sources and release

- Target: https://dormshare.duckdns.org.
- Verified deployment at the start and completion of this session:
  `4dbcbcf21d10ddba2c961f0124f0918fdeec15f1`,
  `sha256:6e433be1c090a6ae1a8611c63e5d9c85d3cd926f443cf97aa9a23519f0706cbe`,
  [Deploy run 49659833589](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49659833589).
- Hassan's [#265 operator evidence](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/issues/265#issuecomment-7750596515)
  records all 11 existing authentication smoke checks passing with a controlled
  verified account during his verification window, whose final release was
  `2a6dbf3116158307a535c271cd712b5f56259542`. Those automated authenticated results
  are attributed to Hassan; they were not rerun by Sherry with extracted browser credentials.

## Independent public API checks

At `2026-12-15T22:19:31Z`, seven checks passed: public health returned HTTP 200 and
healthy JSON; anonymous profile, owner-dashboard and notification requests returned
401; an invalid session returned 401; the demo-account directory and demo-login
endpoints returned 404. Redirects were rejected and requests had timeouts. No
account credentials or raw private response bodies were used or recorded.

## Browser checks

| Check | Observed result |
| --- | --- |
| Signed-out protected dashboard/profile | Both direct visits redirected to sign-in. |
| Registered verified sign-in | User completed sign-in privately; the resulting profile showed email confirmation. |
| Protected pages | Owner dashboard and profile loaded for that signed-in account. |
| Session restoration | Reloading the profile restored the same visible account and confirmed-email state. |
| Controlled report-owner access | A clearly labeled access-control test report was created without a real complaint or third-party target; its owner could reopen it after reload. |
| Sign-out boundary | Sign-out returned to login. Subsequent direct protected dashboard and report visits redirected to login. |
| Cross-account report authorization | PASS: a second authorized verified account could load its own profile, but the first account's controlled report showed `Report not found` and no private report status. Its own profile still worked immediately afterward. The two account identifiers were compared through their visible reputation links; they were different. |

The test report is intentionally retained as verification data; no production
record was deleted, and no moderator/third-party accusation was submitted. Do not
publish credentials, account details, tokens or raw report contents as evidence.
Browser verification completed; final result recorded at `2026-12-15T22:35:50.977138+00:00`.
The second test account was signed out afterward. Master and the latest successful
Deploy run still referenced `4dbcbcf` when finishing the record; no intervening
Deploy run was observed. Release labels come from pipeline evidence rather than
a commit identifier displayed by the app.

## Scope and review

The private report belonged to the first account and was readable after its owner
reloaded it, establishing a positive control before the second account's denial.
The second account remained authenticated and verified before and after the denied
visit, so this is an account-authorization check rather than merely an anonymous
redirect. The observed result is the browser's `Report not found` state; no raw
HTTP response or private report contents are included here. The existing report
route scopes reads to the authenticated reporter and returns 404 to other users.

This covers the specified protected pages, session restoration/logout boundary and
one controlled cross-account report read. It does not claim verification of every
private resource, a cross-account booking case, or a fresh run of all authenticated
smoke-script checks by Sherry. Hassan's automated result and Sherry's independent
API/browser observations are kept separate above. The exact script invocation and
private-environment requirements remain in
[the production verification procedure](266-267-production-verification.md).

No passwords/tokens were extracted from the browser or passed through chat. Raw
account identities, credentials and private record contents are excluded from the
committed evidence. The aggregate working record remains outside Git. Keep #267
open until the team reviews this evidence; merge/closure is a separate team action.
