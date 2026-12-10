export type ClerkEmail = {
  email: string;
  verified: boolean;
  primary: boolean;
};

/** Verified addresses, primary first. Unverified addresses never grant access. */
export function preferredVerifiedEmails(addresses: ClerkEmail[]): string[] {
  const verified = addresses
    .map((item) => ({ ...item, email: item.email.trim().toLowerCase() }))
    .filter((item) => item.verified && item.email.includes("@"));
  const ordered = [...verified.filter((item) => item.primary), ...verified.filter((item) => !item.primary)];
  return [...new Set(ordered.map((item) => item.email))];
}
