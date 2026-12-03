import { query } from "./_generated/server";
import { configuredOAuthProviders, type OAuthProvider } from "./lib/googleAuth";

// Which OAuth providers this deployment serves. The sign-in UI shows a provider
// button only when it is listed here, so publishing credentials turns the
// button on with no rebuild, and removing them turns it off.
export const list = query({
  args: {},
  handler: async (): Promise<OAuthProvider[]> => configuredOAuthProviders(process.env),
});
