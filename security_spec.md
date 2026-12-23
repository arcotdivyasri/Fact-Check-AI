# Security Specification — FactCheck AI (`firestore.rules`)

## 1. Data Invariants
1. Every document in `/verifications/{verificationId}` belongs to exactly one authenticated, email-verified user (`ownerId == request.auth.uid`).
2. `verificationId` and `data.id` must strictly match `^[a-zA-Z0-9_\-]+$` (length 1–128) and `data.id == verificationId`.
3. `verdict` is strictly constrained to `"TRUE" | "MISLEADING" | "FALSE" | "INSUFFICIENT EVIDENCE"`.
4. `confidenceScore` is strictly an integer between `0` and `100`.
5. `createdAt` must strictly equal `request.time` (server-side timestamp integrity).
6. Uploaded image binaries (base64 data URIs or raw buffers) are never persisted in Firestore.
7. Verification history snapshots are immutable: `allow update: if false`. Users may only create, read their own, list their own, or delete their own records.
8. Zero blanket reads: `allow list` enforces `resource.data.ownerId == request.auth.uid`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Create**: Create `/verifications/v_1` with `request.auth == null` → `PERMISSION_DENIED`.
2. **Unverified Email Create**: Create `/verifications/v_2` with `email_verified: false` → `PERMISSION_DENIED`.
3. **Owner Spoofing**: Authenticated as `uid_alice`, create `/verifications/v_3` with `ownerId: "uid_bob"` → `PERMISSION_DENIED`.
4. **Shadow Field Injection**: Create `/verifications/v_4` with extra ghost field `isAdminVerified: true` → `PERMISSION_DENIED`.
5. **ID Poisoning**: Create `/verifications/invalid id with spaces!` or 200-char ID → `PERMISSION_DENIED`.
6. **ID Mismatch**: Create `/verifications/v_5` with `data.id: "v_6"` → `PERMISSION_DENIED`.
7. **Invalid Verdict Enum**: Create `/verifications/v_7` with `verdict: "PROBABLY TRUE"` → `PERMISSION_DENIED`.
8. **Out-of-Bounds Confidence**: Create `/verifications/v_8` with `confidenceScore: 150` or `"85"` → `PERMISSION_DENIED`.
9. **Forged Timestamp**: Create `/verifications/v_9` with client-supplied `createdAt` instead of `request.time` → `PERMISSION_DENIED`.
10. **Denial-of-Wallet String / Array Poisoning**: Create `/verifications/v_10` with `submittedText` length 50000 or 100 items in `supportingEvidence` → `PERMISSION_DENIED`.
11. **Cross-User Read / Delete**: Authenticated as `uid_alice`, `get` or `delete` `/verifications/v_bob_owned` → `PERMISSION_DENIED`.
12. **Immutable Record Tampering**: Authenticated owner attempts `update` on `/verifications/v_owned` changing `verdict` → `PERMISSION_DENIED`.
