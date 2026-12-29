"use client";

import { useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { ChevronLeft, ChevronRight, Pencil, Settings } from "lucide-react";
import { toast } from "sonner";
import { saveCompletedGoal, saveDanceGifBoardDefault } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import {
  counterMonthChoices,
  monthLabel,
  shortMonthLabel,
  type CompletedCounterView,
  type CompletedMonthTotal,
} from "@/lib/completed-counter-model";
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
  const currentMonth = useMemo<CompletedMonthTotal>(
    () => ({
      yearMonth: counter.yearMonth,
      year: counter.year,
      month: counter.month,
      count: counter.count,
      goal: counter.goal,
    }),
    [counter.count, counter.goal, counter.month, counter.year, counter.yearMonth],
  );
  const choices = useMemo(
    () => counterMonthChoices(currentMonth, counter.history),
    [counter.history, currentMonth],
  );
  const [viewedYearMonth, setViewedYearMonth] = useState(counter.yearMonth);
  const viewed = choices.find((month) => month.yearMonth === viewedYearMonth) ?? currentMonth;
  const viewingCurrent = viewed.yearMonth === counter.yearMonth;
  const viewedIndex = Math.max(
    0,
    choices.findIndex((month) => month.yearMonth === viewed.yearMonth),
  );
  const progress = Math.min(100, Math.round((viewed.count / Math.max(viewed.goal, 1)) * 100));
  const goalReached = viewed.count >= viewed.goal;

  const [pending, startTransition] = useTransition();
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState(String(counter.goal));
  const danceOn = useSyncExternalStore(
    subscribeLocalDanceGifPreference,
    () => readLocalDanceGifPreference(window.localStorage, counter.danceGifEnabled),
    () => counter.danceGifEnabled,
  );

  function saveGoal() {
    const next = Number(goalDraft);
    if (next === counter.goal) {
      setEditingGoal(false);
      return;
    }
    startTransition(async () => {
      const result = await saveCompletedGoal(next);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setGoalDraft(String(next));
      setEditingGoal(false);
      toast.success("Monthly goal saved");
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

  function showMonth(yearMonth: string) {
    setViewedYearMonth(yearMonth);
    setEditingGoal(false);
  }

  return (
    <section
      className="flex h-9 shrink-0 items-center gap-1.5 border-b bg-[#f8f5ef] px-2 pr-3 sm:gap-2 sm:px-4"
      aria-label="Completed pieces"
    >
      <div className="flex shrink-0 items-center">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="text-zinc-700"
          aria-label="Previous month"
          disabled={viewedIndex <= 0}
          onClick={() => showMonth(choices[viewedIndex - 1]?.yearMonth ?? counter.yearMonth)}
        >
          <ChevronLeft />
        </Button>
        <span className="min-w-8 text-center text-xs font-medium text-zinc-800 sm:min-w-10">
          {shortMonthLabel(viewed.yearMonth)}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="text-zinc-700"
          aria-label="Next month"
          disabled={viewedIndex >= choices.length - 1}
          onClick={() => showMonth(choices[viewedIndex + 1]?.yearMonth ?? counter.yearMonth)}
        >
          <ChevronRight />
        </Button>
      </div>

      <div className="flex min-w-0 items-center truncate text-xs font-semibold text-zinc-900 sm:text-sm">
        <span className="hidden sm:inline">Completed&nbsp;</span>
        <span>
          {shortMonthLabel(viewed.yearMonth)}: {viewed.count}/
        </span>
        {canEdit && viewingCurrent ? (
          editingGoal ? (
            <form
              className="inline-flex items-center"
              onSubmit={(event) => {
                event.preventDefault();
                saveGoal();
              }}
            >
              <Input
                aria-label="Monthly goal"
                inputMode="numeric"
                value={goalDraft}
                onChange={(event) => setGoalDraft(event.target.value)}
                onBlur={() => saveGoal()}
                className="ml-0.5 inline-flex h-6 w-14 bg-white px-1 text-xs"
                autoFocus
              />
            </form>
          ) : (
            <button
              type="button"
              className="inline-flex items-center gap-0.5 rounded px-0.5 hover:bg-white"
              aria-label={`Edit monthly goal, currently ${counter.goal}`}
              onClick={() => {
                setGoalDraft(String(counter.goal));
                setEditingGoal(true);
              }}
            >
              {viewed.goal}
              <Pencil className="size-3 text-zinc-500" />
            </button>
          )
        ) : (
          viewed.goal
        )}
      </div>

      <div
        className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-full bg-zinc-300"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={viewed.goal}
        aria-valuenow={viewed.count}
        aria-label={`${monthLabel(viewed.yearMonth)} completed pieces`}
      >
        <div
          className={`h-full rounded-full ${goalReached ? "bg-emerald-600" : "bg-[#1c2b26]"}`}
          style={{ width: `${progress}%` }}
        />
      </div>

      {goalReached ? (
        <p className="hidden shrink-0 text-xs font-semibold text-emerald-800 sm:block">Goal reached! Team reward earned</p>
      ) : null}
      {goalReached ? (
        <p className="shrink-0 text-[11px] font-semibold text-emerald-800 sm:hidden">Goal reached</p>
      ) : null}

      {!viewingCurrent ? (
        <Button type="button" variant="ghost" size="xs" className="shrink-0" onClick={() => showMonth(counter.yearMonth)}>
          Now
        </Button>
      ) : null}

      <Popover>
        <PopoverTrigger
          aria-label="Completed counter settings"
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-zinc-700 hover:bg-white"
        >
          <Settings className="size-3.5" />
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={6} collisionPadding={16} className="w-64 max-w-[calc(100vw-2rem)]">
          <p className="font-medium text-zinc-900">Completed counter</p>
          <Label className="flex min-h-9 items-center gap-2 text-sm font-normal">
            <Switch checked={danceOn} onCheckedChange={toggleDance} />
            Dance GIF on this browser
          </Label>
          {canEdit ? (
            <Label className="flex min-h-9 items-center gap-2 text-sm font-normal">
              <Switch checked={counter.danceGifEnabled} onCheckedChange={saveBoardDance} disabled={pending} />
              Dance GIF default for the board
            </Label>
          ) : null}
          <div>
            <p className="text-xs font-semibold tracking-wide text-zinc-700 uppercase">History</p>
            {counter.history.length === 0 ? (
              <p className="mt-1 text-sm text-zinc-600">The monthly log starts with January 2027.</p>
            ) : (
              <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto text-sm text-zinc-700">
                {counter.history.flatMap((year) =>
                  year.months.map((month) => (
                    <li key={month.yearMonth}>
                      <button
                        type="button"
                        className="flex w-full justify-between gap-3 rounded px-1 py-0.5 text-left hover:bg-zinc-100"
                        onClick={() => showMonth(month.yearMonth)}
                      >
                        <span>
                          {monthLabel(month.yearMonth)} {month.year}
                        </span>
                        <span className="font-medium text-zinc-900">
                          {month.count}/{month.goal}
                        </span>
                      </button>
                    </li>
                  )),
                )}
              </ul>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </section>
  );
}
