<script lang="ts">
	// fork: the open-hours switch (docs/features/live-events.md). On starts an open-hours
	// session on the workspace's standing room; off ends it. It is the ordinary live-events
	// API underneath, so the status feed and the widget need nothing new.
	import { api, type LiveEvent, type LiveEventInput } from '$lib/api';
	import { currentUser } from '$lib/stores';
	import { Button, buttonVariants } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Switch } from '$lib/components/ui/switch';
	import CopyLinkButton from './copy-link-button.svelte';
	import { t, tr, localeTag } from '$lib/i18n';
	import { OFFICE_HOURS, SESSION_TYPES, canManageSession, openHoursPlan } from '$lib/live-sessions';
	import { toast } from 'svelte-sonner';

	// `ready`: the page has loaded its list once. Until then the card cannot tell on from off.
	// `roomUrl`: the standing room. The page reads it with every poll of the list, and the
	// card writes it back when it saves, clears or fills the room.
	let {
		events,
		roomUrl = $bindable(''),
		ready = true,
		onChanged
	}: {
		events: LiveEvent[];
		roomUrl?: string;
		ready?: boolean;
		onChanged: () => void | Promise<void>;
	} = $props();

	const OPEN_HOURS_TITLE = SESSION_TYPES[0].titlePrefix;
	const TOAST = {
		on: 'liveEvents.openHours.toast.on',
		alreadyOn: 'liveEvents.openHours.toast.alreadyOn',
		otherRoom: 'liveEvents.openHours.toast.otherRoom',
		off: 'liveEvents.openHours.toast.off',
		offMine: 'liveEvents.openHours.toast.offMine'
	};

	const mine = (e: LiveEvent) => canManageSession($currentUser, e);

	let busy = $state(false);
	// Join and the switch pick the room the same way (openHoursPlan): the live session's
	// link, else the due session's, else the standing room.
	const plan = $derived(openHoursPlan(events, roomUrl, Date.now(), mine));
	const live = $derived(plan.live);
	const isOn = $derived(live.length > 0);
	const joinUrl = $derived(plan.url);
	const statusLine = $derived(isOn ? onLine(live[0]) : $t('liveEvents.openHours.off'));
	// The link the host opened with Join while it was off: "turn it on when you are in the
	// room". If the session then goes live somewhere else, the host is told to join again.
	let opened = '';

	function onLine(e: LiveEvent): string {
		const time = e.started_at
			? new Date(e.started_at).toLocaleTimeString(localeTag(), { hour: 'numeric', minute: '2-digit' })
			: '';
		return tr('liveEvents.openHours.on', { time, host: e.host_name || tr('common.emDash') });
	}

	// The page's list can be half a minute old and the room is another tab's to change, so
	// the switch reads both again right before it acts. Without this a second host could
	// start a second session, or start one on a link that is no longer the room.
	async function latest(): Promise<LiveEvent[]> {
		const [list, room] = await Promise.all([
			api.get<{ live_events: LiveEvent[] }>('/v1/live-events?status=active&limit=200'),
			api.get<{ room_url: string }>('/v1/settings/live-room')
		]);
		roomUrl = room.room_url ?? '';
		return list.live_events ?? [];
	}

	// What to tell the host: `key`, unless they opened a room with Join and open hours are
	// on a different link than that one.
	function told(key: string, url: string | undefined): string {
		return opened && url && url !== opened ? TOAST.otherRoom : key;
	}

	// On the standing room. While there is none, the host's calendar creates a link and
	// that link becomes the room, so the next session (whoever hosts) is on the same one.
	// Returns the catalogue key of what to tell the host.
	async function turnOn(): Promise<string> {
		const now = openHoursPlan(await latest(), roomUrl, Date.now(), mine);
		if (now.live.length > 0) return told(TOAST.alreadyOn, now.live[0].join_url);
		const ev = await startSession(now.due);
		if (!roomUrl && ev.join_url_minted) await keepAsRoom(ev);
		return told(TOAST.on, ev.join_url);
	}

	function startSession(due: LiveEvent | undefined) {
		if (!due) {
			const body: LiveEventInput = { title: OPEN_HOURS_TITLE, kind: OFFICE_HOURS, start_now: true };
			if (roomUrl) body.join_url = roomUrl;
			return api.post<LiveEvent>('/v1/live-events', body);
		}
		return startDue(due);
	}

	// A scheduled session keeps its own link, because the people invited already have it.
	// Only one with no link at all takes the room, so it can still go live.
	async function startDue(due: LiveEvent) {
		if (roomUrl && !due.join_url) await api.patch<LiveEvent>(`/v1/live-events/${due.id}`, { join_url: roomUrl });
		return api.post<LiveEvent>(`/v1/live-events/${due.id}/start`);
	}

	// The API decides whether this link may become the room: only a one-off session's,
	// made since the room was last cleared. A due series session's older link is refused,
	// so "Create new link" is not undone by it.
	async function keepAsRoom(ev: LiveEvent) {
		try {
			const res = await api.post<{ room_url: string }>('/v1/settings/live-room/adopt', { live_event_id: ev.id });
			roomUrl = res.room_url ?? '';
		} catch {
			// The session is on either way; the room fills at the next session that qualifies.
		}
	}

	// Off ends the sessions this user may end: all of them for an admin, their own for a
	// member. Another host's session is left on and the host is told so.
	async function turnOff(): Promise<string> {
		const on = openHoursPlan(await latest(), roomUrl, Date.now(), mine).live;
		const own = on.filter(mine);
		if (on.length > 0 && own.length === 0) throw new Error(tr('liveEvents.openHours.error.notYours'));
		for (const e of own) await api.post<LiveEvent>(`/v1/live-events/${e.id}/end`);
		return own.length < on.length ? TOAST.offMine : TOAST.off;
	}

	async function toggle(on: boolean) {
		if (busy || !ready || on === isOn) return;
		busy = true;
		try {
			const key = await (on ? turnOn() : turnOff());
			(key === TOAST.otherRoom ? toast.warning : toast.success)(tr(key));
		} catch (e: any) {
			toast.error(e.message || tr(on ? 'liveEvents.openHours.error.on' : 'liveEvents.openHours.error.off'));
		} finally {
			opened = '';
			await onChanged();
			busy = false;
		}
	}

	// ---- Room link (admins) ----
	let roomOpen = $state(false);
	let roomDraft = $state('');
	let roomSaving = $state(false);
	let roomError = $state('');

	function openRoom() {
		roomDraft = roomUrl;
		roomError = '';
		roomOpen = true;
	}

	// `link` is what to store: the typed link, or '' so the next session creates a new one.
	async function storeRoom(link: string, done: string) {
		roomSaving = true;
		roomError = '';
		try {
			const res = await api.patch<{ room_url: string }>('/v1/settings/live-room', { room_url: link });
			roomUrl = res.room_url ?? '';
			roomOpen = false;
			toast.success(tr(done));
		} catch (e: any) {
			roomError = e.message || tr('liveEvents.openHours.room.error');
		} finally {
			roomSaving = false;
		}
	}
	const saveRoom = () => storeRoom(roomDraft.trim(), 'liveEvents.openHours.room.saved');
	const newRoom = () => storeRoom('', 'liveEvents.openHours.room.newDone');
</script>

<Dialog.Root bind:open={roomOpen}>
	<Dialog.Content class="max-w-lg">
		<Dialog.Header>
			<Dialog.Title>{$t('liveEvents.openHours.room.title')}</Dialog.Title>
			<Dialog.Description>{$t('liveEvents.openHours.room.description')}</Dialog.Description>
		</Dialog.Header>
		{#if roomError}
			<p class="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{roomError}</p>
		{/if}
		<div class="space-y-1.5">
			<Label for="oh-room">{$t('liveEvents.openHours.room.label')}</Label>
			<div class="flex items-center gap-2">
				<Input id="oh-room" type="url" bind:value={roomDraft} placeholder="https://meet.google.com/…" />
				{#if roomDraft.trim()}<CopyLinkButton url={roomDraft} />{/if}
			</div>
		</div>
		{#if roomUrl}
			<div class="rounded-md border px-3 py-2">
				<p class="text-xs text-muted-foreground">{$t('liveEvents.openHours.room.newHint')}</p>
				<Button variant="outline" size="sm" class="mt-2" onclick={newRoom} disabled={roomSaving}>
					{$t('liveEvents.openHours.room.new')}
				</Button>
			</div>
		{/if}
		<Dialog.Footer class="mt-2">
			<Button variant="outline" onclick={() => (roomOpen = false)} disabled={roomSaving}>{$t('common.cancel')}</Button>
			<Button onclick={saveRoom} disabled={roomSaving}>{roomSaving ? $t('common.saving') : $t('common.save')}</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>

<div class="flex flex-col rounded-lg border bg-card p-4">
	<div class="flex items-start justify-between gap-3">
		<div class="min-w-0">
			<h2 class="flex items-center gap-2 text-sm font-semibold">
				{$t('liveEvents.type.officeHours')}
				{#if isOn}
					<span class="relative flex size-2 text-destructive">
						<span class="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-75"></span>
						<span class="relative inline-flex size-2 rounded-full bg-current"></span>
					</span>
				{/if}
			</h2>
			<p class="mt-1 text-xs text-muted-foreground">{statusLine}</p>
		</div>
		<Switch
			bind:checked={() => isOn, (v) => toggle(v)}
			disabled={busy || !ready}
			aria-label={$t('liveEvents.openHours.switchLabel')}
		/>
	</div>
	<div class="mt-4 flex flex-wrap items-center gap-2">
		{#if joinUrl}
			<a
				href={joinUrl}
				target="_blank"
				rel="noopener noreferrer"
				class={buttonVariants({ variant: 'outline', size: 'sm' })}
				onclick={() => (opened = isOn ? '' : joinUrl)}
			>
				{$t('liveEvents.openHours.join')}
			</a>
		{:else}
			<Button variant="outline" size="sm" disabled>{$t('liveEvents.openHours.join')}</Button>
		{/if}
		{#if $currentUser?.is_admin}
			<Button variant="ghost" size="sm" onclick={openRoom}>{$t('liveEvents.openHours.room.edit')}</Button>
		{/if}
	</div>
	{#if !joinUrl}
		<p class="mt-2 text-xs text-muted-foreground">{$t('liveEvents.openHours.noRoom')}</p>
	{/if}
</div>
