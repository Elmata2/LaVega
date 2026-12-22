import { CONTACT_EMAIL } from "./legal.js";

/* The server has no admin role. Owner-only diagnostics compare the verified
 * session address against this list; everyone else gets a 404. */
export const OWNER_EMAILS: readonly string[] = [CONTACT_EMAIL.toLowerCase()];

export const isOwnerEmail = (email: string | null | undefined): boolean =>
  typeof email === "string" && OWNER_EMAILS.includes(email.trim().toLowerCase());
