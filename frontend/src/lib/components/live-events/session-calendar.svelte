<script lang="ts">
	// fork: month view of live sessions (docs/features/live-events.md, "Calendar view").
	// It draws the rows the page already loaded; picking a session hands it back to the page.
	import type { LiveEvent } from '$lib/api';
	import { Button } from '$lib/components/ui/button';
	import { prefs, weekDays } from '$lib/prefs';
	import { t, localeTag } from '$lib/i18n';
	import {
		SESSION_TYPES,
		TEST_KIND,
		compactTime,
		kindLabel,
		localYMD,
		monthGrid,
		sessionInstant,
		sessionsByDay,
		shortTitle
	} from '$lib/live-sessions';

	// Past sessions are the history rows the page has loaded, so they can be incomplete:
	// `olderAvailable` says more history exists, `pastFilter` names the History filter (its
	// kind's label) when one narrows them. Both are said under the grid, with a way to load more.
	let {
		events,
		onSelect,
		pastFilter = '',
		olderAvailable = false,
		olderLoading = false,
		onLoadOlder
	}: {
		events: LiveEvent[];
		onSelect: (e: LiveEvent) => void;
		pastFilter?: string;
		olderAvailable?: boolean;
		olderLoading?: boolean;
		onLoadOlder?: () => void;
	} = $props();

	const today = new Date();
	let year = $state(today.getFullYear());
	let month = $state(today.getMonth());

	const weekStart = $derived((($prefs.week_start ?? 1) % 7 + 7) % 7);
	const dayNames = $derived(weekDays($t));
	const headings = $derived(Array.from({ length: 7 }, (_, i) => dayNames[(weekStart + i) % 7]));
	const days = $derived(monthGrid(year, month, weekStart));
	const byDay = $derived(sessionsByDay(events));
	const undated = $derived(events.filter((e) => !sessionInstant(e)));
	const monthTitle = $derived(
		new Date(year, month, 1).toLocaleDateString(localeTag(), { month: 'long', year: 'numeric' })
	);
	const todayKey = localYMD(today);

	function step(by: number) {
		const d = new Date(year, month + by, 1);
		year = d.getFullYear();
		month = d.getMonth();
	}
	function goToday() {
		year = today.getFullYear();
		month = today.getMonth();
	}

	function timeOf(e: LiveEvent): string {
		const at = sessionInstant(e);
		return at ? new Date(at).toLocaleTimeString(localeTag(), { hour: 'numeric', minute: '2-digit' }) : '';
	}

	// One tint per type, so a month reads at a glance; anything else (a custom kind) is neutral.
	// SWATCHES are the same colours at full strength, for the legend's small squares.
	const SWATCHES = ['bg-emerald-500', 'bg-violet-500', 'bg-amber-500'];
	const TINTS: Record<string, string> = {
		[SESSION_TYPES[0].kind]: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
		[SESSION_TYPES[1].kind]: 'bg-violet-500/15 text-violet-800 dark:text-violet-300',
		[SESSION_TYPES[2].kind]: 'bg-amber-500/20 text-amber-900 dark:text-amber-300',
		[TEST_KIND]: 'bg-muted text-muted-foreground'
	};
	const NEUTRAL = 'bg-sky-500/15 text-sky-800 dark:text-sky-300';

	function chipClass(e: LiveEvent): string {
		if (e.status === 'cancelled') return 'bg-muted text-muted-foreground line-through';
		if (e.status === 'ended') return 'bg-muted text-muted-foreground';
		return TINTS[e.kind] ?? NEUTRAL;
	}
	function chipTitle(e: LiveEvent): string {
		return `${timeOf(e)} ${e.title} · ${kindLabel(e.kind, $t)} · ${$t(`liveEvents.status.${e.status}`)}`;
	}
</script>

<!-- The chip is a plain <button>, not the ui kit's Button: it is a one-line cell in a
     dense month grid (time + truncated title, tinted by type), and Button's fixed height,
     centred label and variants do not fit that. -->
{#snippet chip(e: LiveEvent)}
	<button
		type="button"
		class="flex w-full items-center gap-1 rounded px-1.5 py-0.5 text-left text-xs hover:opacity-80 {chipClass(e)}"
		title={chipTitle(e)}
		onclick={() => onSelect(e)}
	>
		{#if e.status === 'live'}
			<span class="size-1.5 shrink-0 animate-pulse rounded-full bg-destructive"></span>
		{/if}
		<span class="shrink-0 tabular-nums opacity-80">{compactTime(timeOf(e))}</span>
		<span class="truncate font-medium">{shortTitle(e)}</span>
	</button>
{/snippet}

<div class="rounded-lg border bg-card">
	<div class="flex flex-wrap items-center justify-between gap-3 border-b p-3">
		<h2 class="text-sm font-semibold capitalize">{monthTitle}</h2>
		<div class="flex items-center gap-1">
			<Button variant="outline" size="sm" onclick={goToday}>{$t('liveEvents.calendar.today')}</Button>
			<Button variant="ghost" size="icon" aria-label={$t('common.previous')} onclick={() => step(-1)}>
				<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
			</Button>
			<Button variant="ghost" size="icon" aria-label={$t('common.next')} onclick={() => step(1)}>
				<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
			</Button>
		</div>
	</div>

	<div class="overflow-x-auto">
		<div style="min-width: 640px">
			<div class="grid grid-cols-7 border-b bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
				{#each headings as name}
					<div class="truncate px-2 py-2">{name}</div>
				{/each}
			</div>
			<div class="grid grid-cols-7">
				{#each days as d (d.getTime())}
					{@const key = localYMD(d)}
					<div class="min-h-24 border-b border-r p-1 [&:nth-child(7n)]:border-r-0 {d.getMonth() === month ? '' : 'bg-muted/30'}">
						<p class="mb-1 px-1 text-xs {d.getMonth() === month ? '' : 'text-muted-foreground'}">
							<span class={key === todayKey ? 'inline-flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground' : ''}>
								{d.getDate()}
							</span>
						</p>
						<div class="space-y-1">
							{#each byDay.get(key) ?? [] as e (e.id)}
								{@render chip(e)}
							{/each}
						</div>
					</div>
				{/each}
			</div>
		</div>
	</div>

	<div class="flex flex-wrap items-center gap-x-4 gap-y-1 p-3 text-xs text-muted-foreground">
		{#each SESSION_TYPES as type, i (type.kind)}
			<span class="flex items-center gap-1.5">
				<span class="size-2.5 rounded-sm {SWATCHES[i]}"></span>
				{$t(type.labelKey)}
			</span>
		{/each}
		<span class="ml-auto">{$t('liveEvents.calendar.horizonHint')}</span>
	</div>

	{#if olderAvailable || pastFilter}
		<div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t p-3 text-xs text-muted-foreground">
			{#if pastFilter}
				<span>{$t('liveEvents.calendar.pastFiltered', { kind: pastFilter })}</span>
			{/if}
			{#if olderAvailable}
				<span>{$t('liveEvents.calendar.pastPartial')}</span>
				<Button variant="outline" size="sm" disabled={olderLoading} onclick={() => onLoadOlder?.()}>
					{olderLoading ? $t('common.loading') : $t('liveEvents.calendar.loadOlder')}
				</Button>
			{/if}
		</div>
	{/if}

	{#if undated.length > 0}
		<div class="border-t p-3">
			<p class="mb-1.5 text-xs font-medium text-muted-foreground">{$t('liveEvents.calendar.undated')}</p>
			<div class="flex flex-wrap gap-1.5">
				{#each undated as e (e.id)}
					<div class="max-w-xs">{@render chip(e)}</div>
				{/each}
			</div>
		</div>
	{/if}
</div>
