import { redirect } from "next/navigation";

export default function InStockRedirect() {
  redirect("/to-order?tab=stock");
}
