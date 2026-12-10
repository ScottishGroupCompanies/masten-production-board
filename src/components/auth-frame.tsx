import { MastenWordmark } from "@/components/masten-wordmark";

export function AuthFrame({
  title,
  lede,
  children,
}: {
  title: string;
  lede: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_0.9fr]">
      <section className="hidden flex-col justify-between border-r bg-[#f6f3ec] p-10 text-zinc-900 lg:flex">
        <MastenWordmark size="login" priority />
        <div>
          <h1 className="max-w-md text-4xl font-semibold leading-snug">The floor board for every piece in the shop.</h1>
          <p className="mt-4 max-w-md text-lg leading-relaxed text-zinc-700">
            Work orders, mats, moulding, and pickup. Greenwood Village. One card per piece.
          </p>
        </div>
        <p className="text-base text-zinc-600">2500 E Orchard Rd, Suite A</p>
      </section>
      <section className="flex items-center justify-center px-5 py-10">
        <div className="w-full max-w-sm">
          <MastenWordmark size="login" priority className="lg:hidden" />
          <h2 className="mt-4 text-2xl font-semibold leading-snug lg:mt-0">{title}</h2>
          <p className="mt-1 text-base text-muted-foreground">{lede}</p>
          <div className="mt-6">{children}</div>
        </div>
      </section>
    </div>
  );
}
