# Signup verification interface for #239

This is the binding contract for the signup verification implementation. It extends the code-entry design in docs/superpowers/specs/2026-12-05-signup-email-verification.md.

## Public HTTP contract

- POST /api/auth/signup keeps { fullName, email, password }. Success is 201 with { user: PublicUser, verification: { delivery: "sent" | "failed", retryAfterSeconds: number } }. The account exists after either delivery outcome. There is no token, demoCode or code in this response. Invalid input is 400. Duplicate email stays 409 and never replaces credentials. Missing mail configuration before account creation is 503. A send limit or delivery failure after creation is represented by delivery "failed" and a retry delay so navigation is preserved.
- POST /api/auth/resend-verification takes { email }. It returns 202 with { message: "If this email needs verification, a code will be sent.", retryAfterSeconds: 60 }. The body and status are identical for unknown, verified and eligible addresses, including a provider delivery failure. Configuration or global capacity refusal is a safe 503 before account lookup. Address and IP throttling gives the same 429 behavior before lookup.
- POST /api/auth/verify keeps { email, code }. Success is 200 { user: PublicUser } without a session. Invalid, expired, exhausted, consumed and stale codes share 400 { error: "This verification code is invalid or has expired." }. IP throttling gives 429 and Retry-After. Malformed codes pass through the verification service so attempts cannot bypass IP charging.
- Authentication errors never contain a provider response, address status, digest, code or secret.

PublicUser retains { id, email, displayName, campusArea, emailVerified }.

## Types and service signatures

The following signatures describe contracts only. They are not executable implementation code.

```ts
type EmailInput = { email: unknown; ip: string | undefined };
type VerifyInput = EmailInput & { code: unknown };
type PublicUser = {
  id: string; email: string; displayName: string;
  campusArea: string; emailVerified: boolean;
};
type DeliveryResult = {
  delivery: "sent" | "failed" | "not-required";
  retryAfterSeconds: number;
};
type VerificationMessage = {
  kind: "email-verification"; to: string; code: string; expiresAt: number;
};
type Delivery = (
  message: VerificationMessage,
  options: { signal: AbortSignal }
) => Promise<void>;
interface VerificationService {
  available(): boolean;
  request(input: EmailInput): Promise<DeliveryResult>;
  resend(input: EmailInput): Promise<{ message: string; retryAfterSeconds: number }>;
  verify(input: VerifyInput): Promise<{ user: PublicUser }>;
  idle(): Promise<void>;
}
type VerificationOptions = {
  database?: VerificationDatabase;
  deliver?: Delivery;
  secret?: string;
  now?: () => number;
  repository?: VerificationRepository;
  generateCode?: () => string;
};
declare function createVerification(options: VerificationOptions): VerificationService;
```

available reports whether required mail configuration and persistent dependencies are usable. It performs no delivery. Production cannot select an in-memory fallback. An injected test repository is explicit. request has no arbitrary destination, message kind or body supplied by clients. It supports only normalized NYU email.

The code lifetime is 900000 ms. Wrong-attempt maximum is five. Send spacing is 60000 ms, with five sends/hour/address and twenty sends/hour/direct IP. Verification allows ten attempts per direct IP per fifteen minutes. Raw forwarded headers are not identity inputs. State and limiter counts are bounded. Default metadata capacity is 10000 rows per transient scope and shared mail capacity is twenty. Capacity and policy values are implementation constants unless tests need a bounded explicit policy object.

## Private User state

Add one optional private nested field named verification. It is select:false and always removed by toJSON. Demo validation rejects it. It has no default object and no TTL index.

```ts
type VerificationActive = {
  digest: string;       // 64 lowercase hex HMAC
  expiresAt: Date;
  attempts: number;     // safe integer, 0..5
};
type VerificationHistory = { digest: string; requestedAt: number };
type UserVerification = {
  active?: VerificationActive;
  pendingRevision?: string; // UUID
  recentCodes: VerificationHistory[]; // at most five recent sends
};
type VerificationUser = {
  id: string;
  kind: "registered" | "demo";
  email?: string;
  emailVerified: boolean;
  displayName: string;
  campusArea: string;
  verification?: UserVerification;
};
```

The active digest is HMAC-SHA256 over a separate signup-code domain, normalized email and six-digit code. Address/IP limiter HMAC domains are separate from the code and all recovery domains. Reuse the stable RECOVERY_SECRET as key. Six-digit strings, including leading zeroes, exist only in transient work and the provider message. Recent history retains digests for one hour and prevents reissuing an earlier still-live code. No password salt or authVersion enters signup code validity.

The existing verificationDigest field can remain for isolated legacy repository tests. New public routes never accept its standalone old digest. New signup creates no legacy code. New verification success removes both verification and verificationDigest. Password change operations leave verification untouched.

## VerificationLimit model

Register a new private model and explicit collection verificationLimits on the shared connection.

```ts
type LimitScope = "request-ip" | "request-address" | "verify-ip" | "control";
type DeliveryLease = { id: string; expiresAt: number };
type VerificationLimit = {
  scope: LimitScope;
  keyDigest: string;       // HMAC for identities; fixed digest for control
  times: number[];         // bounded by scope maximum, at most twenty
  expiresAt?: Date;
  revision: number;
  admissions: number[];    // control only, at most twenty fixed public expiries
  jobs: DeliveryLease[];   // control only, at most twenty
};
```

Use unique {scope,keyDigest}, TTL expiresAt and {scope,expiresAt} indexes. Control has no expiresAt and is permanent. Transient rows expire only for cleanup. Limits are enforced using timestamps at use time. No raw email/IP is stored. Do not add this collection to normal demo seed fixtures.

## Repository boundary

```ts
interface VerificationDatabase {
  connection: SharedConnection;
  models: { User: UserModel; VerificationLimit: VerificationLimitModel };
}
interface VerificationTransaction {
  control: VerificationLimit;
  getLimit(scope: LimitScope, keyDigest: string): Promise<VerificationLimit | null>;
  putLimit(value: VerificationLimit): Promise<void>;
  countLimits(scope: LimitScope, time: number): Promise<number>;
  findUser(email: string): Promise<VerificationUser | null>;
  prepareUser(input: {
    id: string; email: string; revision: string;
    recentCodes: VerificationHistory[];
  }): Promise<boolean>;
  activateUser(input: {
    id: string; email: string; revision: string;
    active: VerificationActive;
  }): Promise<boolean>;
  clearPending(input: { id: string; email: string; revision: string }): Promise<void>;
  consumeUser(input: {
    id: string; email: string; digest: string; time: number;
  }): Promise<PublicUser | null>;
  rejectCode(input: {
    id: string; email: string; digest: string; time: number;
  }): Promise<boolean>;
}
interface VerificationRepository {
  transact<T>(work: (context: VerificationTransaction) => Promise<T>): Promise<T>;
}
declare function createVerificationRepository(input: VerificationDatabase): VerificationRepository;
```

All context operations are bound to the same session. The permanent control write serializes short exact-limit and lease changes across processes. User conditional writes require registered, matching ID/email and unverified state. Active consumption and wrong-attempt writes also match the current active digest, deadline and attempts below five. prepareUser sets a new pending revision and digest history without replacing the current active code. activateUser requires that exact pending revision. clearPending removes only that revision. consumeUser atomically verifies and removes all signup state. User methods preserve password, authVersion, profile and recoveryFence. No provider work occurs in a transaction that may retry.

Limits that charge an invalid attempt must commit before the public error is thrown. The transaction result can carry a public error outcome; throwing a public invalid-code error inside the transaction must not undo its attempt increment.

## Delivery and concurrency invariants

Each delivery owns a random revision and a bounded shared lease. Provider work runs outside transactions with a ten-second timeout and abort signal. Activation requires a current unexpired lease, matching pending revision, unverified User and code deadline still in the future. Release and failure cleanup affect only the caller's lease and pending revision. Older completion cannot activate after a newer resend or after verification. Failure preserves the previous active digest and attempt count. A code sent but not safely activated is rejected. idle waits for currently owned mail work for test/shutdown coordination.

Signup request waits for its bounded provider result so it can return the public
delivery status for the account just created. Public resend reserves work and
returns its generic confirmation before provider delivery. It never waits for
the provider only for eligible addresses. Background work uses the same shared
leases, revision guards and timeout, and is included in idle coordination.

Public admission is separate from private mail leases. Every admitted eligible,
unknown or verified address holds one private control-row expiry for 25 seconds.
There are at most twenty such public reservations. They are checked before User
lookup and remain occupied after no email, success, failure or private lease
release. At the deadline, another service instance can reuse the capacity.
Public admission never depends on private job count. If all twenty private mail
leases are busy, admitted resend still returns the generic acknowledgement and
leaves User verification state unchanged. Existing control rows with no
admissions field start with an empty array. The field is private, bounded,
initialized, selected and persisted beside jobs in the shared transaction.

New requests reserve a digest history entry before delivery. Failed or timed-out sends still count toward send limits and history, so retry behavior cannot create a mail flood or a repeat-code alias. Histories and all arrays stay bounded.

## Modules and integration

- models/user.js owns private verification schema and serializer/demo protections.
- models/verificationLimit.js owns private limit schema and indexes.
- models/index.js registers VerificationLimit on the existing connection.
- services/verificationRepository.js owns transactional limit and User operations.
- services/verification.js owns the request and verify contract, HMAC domains, policy, leases and delivery coordination.
- services/recoveryDelivery.js adds only the email-verification message kind. Recovery message payloads stay compatible.
- routes/accounts.js delegates signup send, resend and code verification to app.locals.verification. Profile projection remains explicit.
- app.js constructs the persistent service using existing validated mail configuration unless an explicit test service is injected.
- services/accounts.js creates accounts without a legacy digest when credentials.code is absent. Existing private password operations remain unchanged.
- Test helpers may inject a synthetic verification adapter and expose captured messages only in test code. No service accessor returns production codes.

## Frontend contract

createAuthSession adds resendVerification(email?: string). With a supplied normalized NYU email it can start or reopen pending verification. Without an argument it uses the current pending email. It calls only the resend endpoint above. It preserves request-ID, pending-object and session invalidation guards.

PendingSignup contains only email plus public cooldown/delivery state. readPendingSignup ignores and never returns old demoCode fields. Storage writes use an explicit allowlist. Verification requires a pending email, not a code in storage. Successful verification clears pending storage. Reset continuation checks pending email rather than demoCode.

VerifyEmail uses six-digit entry, destination email, fifteen-minute expiry copy and real resend. Confirm and resend are mutually disabled while either action is in flight. It shows request, cooldown, success and safe error states. Users can reopen verification through an email entry action from login. Resend success uses the generic server message and never claims inbox delivery. Signup delivery "failed" still navigates to verification and displays a retry notice.

## Errors and non-goals

Use the existing HttpError hierarchy with safe authored messages and optional retryAfter. Configuration/database/capacity errors are 503. Throttle errors are 429. Malformed or invalid verification is 400. Provider details are neither logged nor returned.

This work does not change recovery codes, password policy, JWT contracts, demo login, other feature models, sender identity or deployment. It does not send live mail, import credentials, add dependencies, seed private verification state or merge a PR. Live inbox delivery remains a separately authorized check.

