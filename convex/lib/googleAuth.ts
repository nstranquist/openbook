// nicos google-auth helper v2 — canonical source:
//   nicos-tools/nicos-dev/internal/stack/scaffold/templates/convex/convex/lib/googleAuth.ts
// Products vendor this file byte-for-byte. `ndev stack auth google doctor`
// compares its digest, so edit the canonical copy and re-vendor; do not fork it.
//
// OAuth providers for Convex Auth with three guarantees:
//   1. A provider registers only when its complete credential pair exists on
//      the deployment. A partial pair throws at deploy time, so a deployment
//      never shows a sign-in button that cannot work.
//   2. A Google identity links to an existing account only when Google says
//      the email is verified (`email_verified === true`). Convex Auth would
//      otherwise treat every OAuth email as verified.
//   3. A GitHub identity carries only the primary address that GitHub's
//      /user/emails endpoint marks verified, never the public profile email.
//
// Emails are trimmed and lowercased, so an OAuth identity and a password
// account for the same address meet on one normalized value.
//
// Credentials: `ndev stack auth google publish` sets AUTH_GOOGLE_ID,
// AUTH_GOOGLE_SECRET, and SITE_URL on the deployment from the vault (and
// CUSTOM_AUTH_SITE_URL when the product's domain fronts the deployment).
import GitHub from "@auth/core/providers/github";
import Google from "@auth/core/providers/google";

export type OAuthProvider = "github" | "google";

type Environment = Readonly<Record<string, string | undefined>>;

const MAX_CREDENTIAL_LENGTH = 4096;
const MAX_NAME_LENGTH = 120;
const MAX_EMAIL_BYTES = 254;
const CONTROL_CHARS = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}-${String.fromCharCode(0x9f)}]`,
);

function malformed(value: string): boolean {
  return (
    value !== value.trim() ||
    value.length > MAX_CREDENTIAL_LENGTH ||
    CONTROL_CHARS.test(value)
  );
}

/** True when both halves exist, false when neither does; throws for a partial or malformed pair. */
export function configuredPair(
  environment: Environment,
  idName: string,
  secretName: string,
): boolean {
  const id = environment[idName] ?? "";
  const secret = environment[secretName] ?? "";
  if (id === "" && secret === "") return false;
  if (id === "" || secret === "" || malformed(id) || malformed(secret)) {
    throw new Error(
      `${idName} and ${secretName} must be set together as a valid pair`,
    );
  }
  return true;
}

/** The providers this deployment can serve. The sign-in UI reads it through `authProviders.list`. */
export function configuredOAuthProviders(
  environment: Environment,
): OAuthProvider[] {
  const providers: OAuthProvider[] = [];
  if (configuredPair(environment, "AUTH_GITHUB_ID", "AUTH_GITHUB_SECRET"))
    providers.push("github");
  if (configuredPair(environment, "AUTH_GOOGLE_ID", "AUTH_GOOGLE_SECRET"))
    providers.push("google");
  return providers;
}

/** Trim and lowercase an address; throw unless it is one bounded local@domain value. */
export function normalizeOAuthEmail(value: string): string {
  const email = value.trim().toLowerCase();
  const at = email.indexOf("@");
  if (
    new TextEncoder().encode(email).length > MAX_EMAIL_BYTES ||
    at < 1 ||
    at !== email.lastIndexOf("@") ||
    at === email.length - 1 ||
    /\s/.test(email) ||
    CONTROL_CHARS.test(email)
  ) {
    throw new Error("OAuth sign-in returned an invalid email address");
  }
  return email;
}

/** A display name only when it is already trimmed, short, and free of control characters. */
function safeName(value: unknown): string | undefined {
  if (typeof value !== "string" || value === "" || value !== value.trim())
    return undefined;
  if (value.length > MAX_NAME_LENGTH || CONTROL_CHARS.test(value))
    return undefined;
  return value;
}

function safeAccountID(value: string): boolean {
  return value.length >= 1 && value.length <= 255 && !CONTROL_CHARS.test(value);
}

interface GoogleProfileClaims {
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
  picture?: unknown;
}

export interface VerifiedOAuthProfile {
  id: string;
  email: string;
  emailVerified: true;
  name?: string;
  image?: string;
}

/** Map Google's OIDC claims to a Convex Auth profile, or throw when the email is not verified. */
export function verifiedGoogleProfile(
  claims: GoogleProfileClaims,
): VerifiedOAuthProfile {
  if (
    !claims ||
    typeof claims !== "object" ||
    typeof claims.sub !== "string" ||
    !safeAccountID(claims.sub) ||
    typeof claims.email !== "string" ||
    claims.email_verified !== true
  ) {
    throw new Error("Google sign-in requires a verified email address");
  }
  const profile: VerifiedOAuthProfile = {
    id: claims.sub,
    email: normalizeOAuthEmail(claims.email),
    emailVerified: true,
  };
  const name = safeName(claims.name);
  if (name) profile.name = name;
  if (
    typeof claims.picture === "string" &&
    claims.picture.startsWith("https://") &&
    claims.picture.length <= 2048
  ) {
    profile.image = claims.picture;
  }
  return profile;
}

interface GitHubEmailRecord {
  email?: unknown;
  primary?: unknown;
  verified?: unknown;
}

/** The primary address GitHub marks verified, from GET /user/emails; throws when there is none. */
export function selectVerifiedGitHubEmail(records: unknown): string {
  const match = Array.isArray(records)
    ? records.find(
        (entry): entry is GitHubEmailRecord & { email: string } =>
          Boolean(entry) &&
          typeof entry === "object" &&
          (entry as GitHubEmailRecord).primary === true &&
          (entry as GitHubEmailRecord).verified === true &&
          typeof (entry as GitHubEmailRecord).email === "string",
      )
    : undefined;
  if (!match)
    throw new Error("GitHub sign-in requires a verified primary email address");
  return normalizeOAuthEmail(match.email);
}

interface GitHubProfileClaims {
  id?: unknown;
  login?: unknown;
  name?: unknown;
  avatar_url?: unknown;
  verifiedPrimaryEmail?: unknown;
}

/** Map GitHub's /user response (plus the verified primary email) to a Convex Auth profile. */
export function verifiedGitHubProfile(
  claims: GitHubProfileClaims,
): VerifiedOAuthProfile {
  const id =
    typeof claims?.id === "number" &&
    Number.isSafeInteger(claims.id) &&
    claims.id > 0
      ? String(claims.id)
      : typeof claims?.id === "string"
        ? claims.id
        : "";
  if (
    !claims ||
    typeof claims !== "object" ||
    !safeAccountID(id) ||
    typeof claims.verifiedPrimaryEmail !== "string"
  ) {
    throw new Error("GitHub sign-in requires a verified primary email address");
  }
  const profile: VerifiedOAuthProfile = {
    id,
    email: normalizeOAuthEmail(claims.verifiedPrimaryEmail),
    emailVerified: true,
  };
  const name = safeName(claims.name) ?? safeName(claims.login);
  if (name) profile.name = name;
  if (
    typeof claims.avatar_url === "string" &&
    claims.avatar_url.startsWith("https://") &&
    claims.avatar_url.length <= 2048
  ) {
    profile.image = claims.avatar_url;
  }
  return profile;
}

/** GitHub with /user/emails as the only email source. */
function githubProvider() {
  return GitHub({
    allowDangerousEmailAccountLinking: false,
    userinfo: {
      url: "https://api.github.com/user",
      async request({
        tokens,
      }: {
        tokens: { access_token?: string };
      }): Promise<Record<string, unknown>> {
        const headers = {
          Authorization: `Bearer ${tokens.access_token ?? ""}`,
          "User-Agent": "convex-auth",
          Accept: "application/vnd.github+json",
        };
        const [user, emails] = await Promise.all([
          fetch("https://api.github.com/user", { headers }),
          fetch("https://api.github.com/user/emails", { headers }),
        ]);
        if (!user.ok || !emails.ok)
          throw new Error("GitHub profile verification failed");
        return {
          ...((await user.json()) as Record<string, unknown>),
          verifiedPrimaryEmail: selectVerifiedGitHubEmail(await emails.json()),
        };
      },
    },
    profile: verifiedGitHubProfile,
  });
}

/** Spread into `convexAuth({ providers: [Password, ...oauthProviders(process.env)] })`. */
export function oauthProviders(environment: Environment) {
  const configured = configuredOAuthProviders(environment);
  return [
    ...(configured.includes("github") ? [githubProvider()] : []),
    ...(configured.includes("google")
      ? [
          Google({
            allowDangerousEmailAccountLinking: false,
            profile: verifiedGoogleProfile,
          }),
        ]
      : []),
  ];
}
