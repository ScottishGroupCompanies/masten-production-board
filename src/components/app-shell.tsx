import Link from "next/link";
import { Suspense } from "react";
import { AccountButton } from "@/components/account-button";
import { BoardHomeLink } from "@/components/board-home-link";
import { ClearLoadError } from "@/components/clear-load-error";
import { MastenWordmark } from "@/components/masten-wordmark";
import { canOpenUsers, roleLabel } from "@/lib/access";
import type { CurrentUser } from "@/lib/auth";

function NavLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`shrink-0 rounded-md px-2 py-2 text-sm sm:px-2.5 ${active ? "bg-zinc-100 font-medium text-zinc-900" : "text-zinc-600 hover:bg-zinc-100"}`}
    >
      {children}
    </Link>
  );
}

export function AppShell({
  user,
  active,
  children,
}: {
  user: CurrentUser;
  active: "board" | "order" | "inventory" | "clients" | "card" | "users" | "discontinued";
  children: React.ReactNode;
}) {
  const fullAccess = canOpenUsers(user.role);
  return (
    <div className="flex h-dvh flex-col print:h-auto">
      <ClearLoadError />
      <header className="no-print flex shrink-0 flex-wrap items-center gap-2 border-b bg-[#f8f5ef] px-3 py-2 text-zinc-900 sm:flex-nowrap sm:gap-x-3 sm:px-4 sm:py-2.5">
        <BoardHomeLink className="flex shrink-0 items-center gap-3" ariaLabel="Masten production board">
          <MastenWordmark priority />
          <span className="hidden text-sm font-medium leading-tight text-zinc-700 md:block">Production board</span>
        </BoardHomeLink>
        <nav className="order-3 flex w-full min-w-0 items-center gap-1 overflow-x-auto sm:order-none sm:ml-1 sm:w-auto sm:flex-1">
          <BoardHomeLink
            ariaCurrent={active === "board" ? "page" : undefined}
            className={`shrink-0 rounded-md px-2 py-2 text-sm sm:px-2.5 ${active === "board" ? "bg-zinc-100 font-medium text-zinc-900" : "text-zinc-600 hover:bg-zinc-100"}`}
          >
            Board
          </BoardHomeLink>
          <NavLink href="/to-order" active={active === "order"}>
            To order
          </NavLink>
          <NavLink href="/inventory" active={active === "inventory"}>
            Inventory
          </NavLink>
          <NavLink href="/clients" active={active === "clients"}>
            Clients
          </NavLink>
          {fullAccess ? (
            <NavLink href="/users" active={active === "users"}>
              Users
            </NavLink>
          ) : null}
          {fullAccess ? (
            <NavLink href="/discontinued" active={active === "discontinued"}>
              Discontinued
            </NavLink>
          ) : null}
        </nav>
        <div className="ml-auto flex items-center gap-2 sm:ml-0">
          <div className="hidden text-right sm:block">
            <div className="text-sm leading-tight">{user.name}</div>
            <div className="text-xs text-zinc-600">{roleLabel(user.role)}</div>
          </div>
          <Suspense fallback={<span className="inline-block size-8 rounded-full bg-zinc-200" aria-hidden />}>
            <AccountButton />
          </Suspense>
        </div>
      </header>
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}
