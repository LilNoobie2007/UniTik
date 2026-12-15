"use client";

import { ArrowUpDown, Calendar, Search, Tag, X } from "lucide-react";

export type DiscoveryWhen = "all" | "upcoming" | "week" | "past";
export type DiscoverySort = "date_asc" | "date_desc" | "popular" | "newest";

type EventDiscoveryBarProps = {
  search: string;
  onSearchChange: (value: string) => void;
  selectedTag: string;
  onSelectTag: (tag: string) => void;
  availableTags: string[];
  whenFilter: DiscoveryWhen;
  onWhenChange: (value: DiscoveryWhen) => void;
  sortBy: DiscoverySort;
  onSortChange: (value: DiscoverySort) => void;
  resultCount: number;
  loading: boolean;
  onReset: () => void;
};

const WHEN_OPTIONS: { value: DiscoveryWhen; label: string }[] = [
  { value: "all", label: "All Dates" },
  { value: "upcoming", label: "Upcoming" },
  { value: "week", label: "This Week" },
  { value: "past", label: "Past" },
];

export function EventDiscoveryBar({
  search,
  onSearchChange,
  selectedTag,
  onSelectTag,
  availableTags,
  whenFilter,
  onWhenChange,
  sortBy,
  onSortChange,
  resultCount,
  loading,
  onReset,
}: EventDiscoveryBarProps) {
  const hasActiveFilters =
    search.trim() !== "" ||
    selectedTag !== "" ||
    whenFilter !== "all" ||
    sortBy !== "date_asc";

  return (
    <div className="space-y-4 border border-fg bg-surface p-4 rounded-card shadow-[4px_4px_0px_var(--fg)] sm:p-5">
      {/* Row 1: Search Input + Sort Dropdown */}
      <div className="grid gap-3 sm:grid-cols-12">
        <div className="relative sm:col-span-7">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
            strokeWidth={1.75}
          />
          <input
            type="search"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search events, fests, venues, committees, or tags…"
            aria-label="Search campus events"
            className="h-11 w-full rounded-card border border-line bg-bg pl-10 pr-9 text-sm text-fg placeholder:text-muted/65 focus:border-fg"
          />
          {search !== "" ? (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center text-muted hover:text-fg"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-2 sm:col-span-5">
          <label
            htmlFor="discovery-sort"
            className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted"
          >
            <ArrowUpDown className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
            Sort
          </label>
          <select
            id="discovery-sort"
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as DiscoverySort)}
            className="h-11 flex-1 rounded-card border border-line bg-bg px-3 font-mono text-xs font-semibold text-fg focus:border-fg"
          >
            <option value="date_asc">Date · Soonest First</option>
            <option value="date_desc">Date · Latest First</option>
            <option value="popular">Popularity · Most Viewed</option>
            <option value="newest">Recently Published</option>
          </select>
        </div>
      </div>

      {/* Row 2: Date Window Pills + Status/Reset */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-line pt-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
            <Calendar className="h-3 w-3 text-fg" strokeWidth={1.75} />
            Window
          </span>
          {WHEN_OPTIONS.map((opt) => {
            const active = whenFilter === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => onWhenChange(opt.value)}
                className={`h-8 rounded-sm border px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors ${
                  active
                    ? "border-fg bg-fg text-bg"
                    : "border-line bg-bg text-muted hover:border-fg hover:text-fg"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 font-mono text-[11px]">
          <span className="uppercase tracking-wider text-muted tabular-nums">
            {loading
              ? "Filtering…"
              : `${resultCount} ${resultCount === 1 ? "Match" : "Matches"}`}
          </span>
          {hasActiveFilters ? (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1 font-bold uppercase tracking-wider text-accent underline underline-offset-4"
            >
              <X className="h-3 w-3" strokeWidth={2} />
              Reset
            </button>
          ) : null}
        </div>
      </div>

      {/* Row 3: Category Tag Pills */}
      {availableTags.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-dashed border-line pt-3.5">
          <span className="mr-1 inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
            <Tag className="h-3 w-3 text-accent" strokeWidth={1.75} />
            Tags
          </span>
          <button
            type="button"
            onClick={() => onSelectTag("")}
            className={`h-7 rounded-sm border px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors ${
              selectedTag === ""
                ? "border-fg bg-fg text-bg"
                : "border-line bg-bg text-muted hover:border-fg hover:text-fg"
            }`}
          >
            All
          </button>
          {availableTags.map((tag) => {
            const active = selectedTag.toLowerCase() === tag.toLowerCase();
            return (
              <button
                key={tag}
                type="button"
                onClick={() => onSelectTag(active ? "" : tag)}
                className={`h-7 rounded-sm border px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors ${
                  active
                    ? "border-fg bg-accent text-accent-fg"
                    : "border-line bg-bg text-fg hover:border-fg"
                }`}
              >
                #{tag}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}