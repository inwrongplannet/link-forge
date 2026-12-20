import { ApiError, type FieldError } from "./api";

export type Context = "signIn" | "signUp" | "createLink" | "editLink" | "updateLink" | "deleteLink" | "loadLinks" | "analytics";

const wait = (s?: number) => (s ? `Try again in ${s} second${s === 1 ? "" : "s"}.` : "Try again in a moment.");

// One sentence per problem the person can fix, so they never see a raw server message.
function fieldMessage(f: FieldError): string {
  const field = f.field.replace(/^body\./, "");
  const text = f.message.toLowerCase();
  if (field === "password") return "Your password needs at least 8 characters.";
  if (field === "email") return "Enter a valid email address, like name@company.com.";
  if (field === "username") return "Enter a username.";
  if (field === "custom_alias") {
    if (text.includes("reserved")) return "That alias is reserved. Pick another.";
    if (text.includes("alphanumeric")) return "Aliases can only use letters and numbers.";
    if (text.includes("at most") || text.includes("characters")) return "Aliases can be up to 16 characters.";
    return "That alias isn't valid. Use up to 16 letters or numbers.";
  }
  if (field === "original_url") return "Enter a full web address, like https://example.com/page.";
  if (field === "expires_at") return "That expiry date isn't valid. Pick a date and time.";
  return "Check the details you entered and try again.";
}

export function explain(e: unknown, ctx: Context, extra: { alias?: string } = {}): string {
  if (!(e instanceof ApiError)) return "Something went wrong. Try again.";
  const { status, message, fields, retryAfter } = e;

  if (status === 0) return "Can't reach the server. Check your connection and try again.";
  if (status === 429) return `You're going too fast. ${wait(retryAfter)}`;
  if (status === 503) return `The server is busy right now. ${wait(retryAfter ?? 5)}`;
  if (status >= 500) return "Something went wrong on our side. Try again in a moment.";

  if (status === 401) {
    return ctx === "signIn" ? "That email and password don't match. Check them and try again." : "Your session expired. Sign in again.";
  }
  if (status === 403) return "That link belongs to someone else, so you can't change it.";
  if (status === 404) return "That link doesn't exist anymore. It may have been deleted.";

  if (status === 409) {
    if (ctx === "signUp") return "An account with that email or username already exists. Try signing in instead.";
    if (/taken/i.test(message)) return `The alias "${extra.alias ?? ""}" is already taken. Try a different one.`.replace('"" ', "That alias ");
    if (/invalid url/i.test(message)) return "That doesn't look like a web address. Start it with http:// or https://.";
  }

  if (status === 422 && fields.length) {
    return [...new Set(fields.map(fieldMessage))].join(" ");
  }
  return "That didn't work. Check what you entered and try again.";
}
