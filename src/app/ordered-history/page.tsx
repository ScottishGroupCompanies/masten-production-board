import { redirect } from "next/navigation";

export default function OrderedHistoryRedirect() {
  redirect("/to-order?tab=history");
}
