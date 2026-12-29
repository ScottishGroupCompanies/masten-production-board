"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { toast } from "sonner";
import { saveCompletedGoal, saveDanceGifBoardDefault } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { monthLabel, type CompletedCounterView } from "@/lib/completed-counter-model";
import {
  readLocalDanceGifPreference,
  subscribeLocalDanceGifPreference,
  writeLocalDanceGifPreference,
} from "@/lib/completed-dance";

export function CompletedCounterSection({
  counter,
  canEdit,
}: {
  counter: CompletedCounterView;
  canEdit: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [goalDraft, setGoalDraft] = useState(String(counter.goal));
  const danceOn = useSyncExternalStore(
    subscribeLocalDanceGifPreference,
    () => readLocalDanceGifPreference(window.localStorage, counter.danceGifEnabled),
    () => counter.danceGifEnabled,
  );
  const progress = Math.min(100, Math.round((counter.count / Math.max(counter.goal, 1)) * 100));

  function saveGoal() {
    const next = Number(goalDraft);
    startTransition(async () => {
      const result = await saveCompletedGoal(next);
      if (!result.ok) toast.error(result.error);
      else {
        setGoalDraft(String(next));
        toast.success("Monthly goal saved");
      }
    });
  }

  function toggleDance(next: boolean) {
    writeLocalDanceGifPreference(window.localStorage, next);
  }

  function saveBoardDance(next: boolean) {
    startTransition(async () => {
      const result = await saveDanceGifBoardDefault(next);
      if (!result.ok) toast.error(result.error);
    });
  }

  const details = (goalId: string) => (
    <div className="flex w-full flex-col gap-2 lg:max-w-sm">
      {canEdit ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            saveGoal();
          }}
        >
          <div className="min-w-0 flex-1 space-y-1">
            <Label htmlFor={goalId}>Monthly goal</Label>
            <Input
              key={`${goalId}-${counter.goal}`}
              id={goalId}
              inputMode="numeric"
              value={goalDraft}
              onChange={(event) => setGoalDraft(event.target.value)}
              className="h-11 bg-white"
            />
          </div>
          <Button type="submit" className="h-11" disabled={pending}>
            Save goal
          </Button>
        </form>
      ) : (
        <p className="text-sm text-zinc-600">Monthly goal {counter.goal}</p>
      )}
      <Label className="flex h-11 items-center gap-2 rounded-lg border bg-white px-2.5 text-sm font-normal">
        <Switch checked={danceOn} onCheckedChange={toggleDance} />
        Dance GIF on this browser
      </Label>
      {canEdit ? (
        <Label className="flex h-11 items-center gap-2 rounded-lg border bg-white px-2.5 text-sm font-normal">
          <Switch
            checked={counter.danceGifEnabled}
            onCheckedChange={(next) => {
              saveBoardDance(next);
            }}
          />
          Dance GIF default for the board
        </Label>
      ) : null}
      <div>
        <h3 className="text-xs font-semibold tracking-wide text-zinc-700 uppercase">History</h3>
        {counter.history.length === 0 ? (
          <p className="mt-1 text-sm text-zinc-600">The monthly log starts with January 2027.</p>
        ) : (
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {counter.history.map((year) => (
              <div key={year.year} className="rounded-lg border bg-white p-2.5">
                <p className="text-sm font-semibold">{year.year}</p>
                <ul className="mt-1 space-y-0.5 text-sm text-zinc-700">
                  {year.months.map((month) => (
                    <li key={month.yearMonth} className="flex justify-between gap-3">
                      <span>{monthLabel(month.yearMonth)}</span>
                      <span className="font-medium text-zinc-900">
                        {month.count}/{month.goal}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <section className="shrink-0 border-b bg-[#f8f5ef] px-3 py-2 sm:px-4 sm:py-3" aria-labelledby="completed-counter-heading">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-start lg:justify-between lg:gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="completed-counter-heading" className="text-sm font-semibold text-zinc-900">
              Completed pieces this month
            </h2>
            <p className="text-xs text-zinc-600">{monthLabel(counter.yearMonth)} {counter.year}</p>
          </div>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl">
            {counter.count}/{counter.goal}
          </p>
          <div className="mt-2 h-3 overflow-hidden rounded-full bg-zinc-200" role="progressbar" aria-valuemin={0} aria-valuemax={counter.goal} aria-valuenow={counter.count} aria-label="Monthly completed pieces">
            <div
              className={`h-full rounded-full ${counter.goalReached ? "bg-emerald-600" : "bg-[#1c2b26]"}`}
              style={{ width: `${progress}%` }}
            />
          </div>
          {counter.goalReached ? (
            <p className="mt-2 rounded-md bg-emerald-100 px-2.5 py-1.5 text-sm font-semibold text-emerald-950">
              Goal reached! Team reward earned
            </p>
          ) : (
            <p className="mt-2 text-xs text-zinc-600">
              Unique cards moved into Completed. Re-dos and quality rejects do not count. Normal volume is 90–110.
            </p>
          )}
        </div>
        <details className="lg:hidden">
          <summary className="flex h-11 cursor-pointer items-center text-sm font-medium text-zinc-800">
            Goal, dance GIF, and history
          </summary>
          <div className="pb-1">{details("completed-goal-mobile")}</div>
        </details>
        <div className="hidden lg:block">{details("completed-goal")}</div>
      </div>
    </section>
  );
}
