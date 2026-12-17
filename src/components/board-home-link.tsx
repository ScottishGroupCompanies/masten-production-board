"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { cardBackHref, cardBackLink, isCardLocation } from "@/lib/card-navigation";

/** Home control. From a card it replaces the entry with the main board. */
export function BoardHomeLink({
  className,
  ariaLabel,
  ariaCurrent,
  children,
}: {
  className?: string;
  ariaLabel?: string;
  ariaCurrent?: "page";
  children: React.ReactNode;
}) {
  const router = useRouter();
  const link = cardBackLink();
  return (
    <Link
      href={link.href}
      aria-label={ariaLabel}
      aria-current={ariaCurrent}
      className={className}
      onClick={(event) => {
        if (!isCardLocation(window.location.pathname, window.location.search)) return;
        event.preventDefault();
        router.replace(cardBackHref(), { scroll: false });
      }}
    >
      {children}
    </Link>
  );
}
