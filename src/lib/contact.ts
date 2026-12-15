const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

export function phoneDigits(phone: string): string {
  return phone.replace(/\D/g, "");
}

function samePhone(chunk: string, digits: string): boolean {
  const found = phoneDigits(chunk);
  if (found.length < 7 || digits.length < 7) return false;
  return found === digits || found.endsWith(digits) || digits.endsWith(found);
}

/**
 * Keep the customer email in its own field and drop the customer phones from
 * Additional Contact Info. A different number, such as a spouse or designer, stays.
 * `phone` may be the title number or every stored number (cell, home, and work).
 */
export function tidyContact(additional: string, phone: string | readonly string[], email: string): { email: string; additional: string } {
  let text = additional ?? "";
  let found = email.trim();
  if (!found) {
    const match = text.match(EMAIL);
    if (match) found = match[0];
  }
  if (found) {
    text = text.replace(new RegExp(found.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), " ");
  }
  const numbers = (Array.isArray(phone) ? phone : [phone]).map((item) => phoneDigits(item)).filter((digits) => digits.length >= 7);
  if (numbers.length) {
    text = text.replace(/\+?\d[\d\s().-]{6,}\d/g, (chunk) => (numbers.some((digits) => samePhone(chunk, digits)) ? " " : chunk));
  }
  text = text
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,;])/g, "$1")
    .replace(/^[\s,;|/.-]+|[\s,;|/.-]+$/g, "")
    .trim();
  return { email: found, additional: text };
}
