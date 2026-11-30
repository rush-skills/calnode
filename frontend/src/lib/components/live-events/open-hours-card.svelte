<script lang="ts">
	// fork: the open-hours switch (docs/features/live-events.md). On starts an open-hours
	// session on the workspace's standing room; off ends it. It is the ordinary live-events
	// API underneath, so the status feed and the widget need nothing new.
	import { onMount } from 'svelte';
	import { api, type LiveEvent, type LiveEventInput } from '$lib/api';
	import { currentUser } from '$lib/stores';
	import { Button, buttonVariants } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Switch } from '$lib/components/ui/switch';
	import { t, tr, localeTag } from '$lib/i18n';
	import { OFFICE_HOURS, SESSION_TYPES, dueOpenHours } from '$lib/live-sessions';
	import { toast } from 'svelte-sonner';

	let { events, onChanged }: { events: LiveEvent[]; onChanged: () => void | Promise<void> } = $props();

	const OPEN_HOURS_TITLE = SESSION_TYPES[0].titlePrefix;

	let roomUrl = $state('');
	let busy = $state(false);
	const live = $derived(events.filter((e) => e.kind === OFFICE_HOURS && e.status === 'live'));
	const isOn = $derived(live.length > 0);
	// While it is on, Join goes where the customers go, even if that is not the standing room.
	const joinUrl = $derived(live[0]?.join_url || roomUrl);
	const statusLine = $derived(isOn ? onLine(live[0]) : $t('liveEvents.openHours.off'));

	function onLine(e: LiveEvent): string {
		const time = e.started_at
			? new Date(e.started_at).toLocaleTimeString(localeTag(), { hour: 'numeric', minute: '2-digit' })
			: '';
		return tr('liveEvents.openHours.on', { time, host: e.host_name || tr('common.emDash') });
	}

	onMount(async () => {
		try {
			roomUrl = (await api.get<{ room_url: string }>('/v1/settings/live-room')).room_url ?? '';
		} catch (e: any) {
			toast.error(e.message || tr('liveEvents.openHours.error.room'));
		}
	});

	// On the standing room. While there is none, the host's calendar creates a link and
	// that link becomes the room, so the next session (whoever hosts) is on the same one.
	async function turnOn() {
		const ev = await startSession();
		if (!roomUrl && ev.join_url_minted) await keepAsRoom(ev);
	}

	function startSession() {
		const due = dueOpenHours(events, Date.now());
		if (due) return api.post<LiveEvent>(`/v1/live-events/${due.id}/start`);
		const body: LiveEventInput = { title: OPEN_HOURS_TITLE, kind: OFFICE_HOURS, start_now: true };
		if (roomUrl) body.join_url = roomUrl;
		return api.post<LiveEvent>('/v1/live-events', body);
	}

	async function keepAsRoom(ev: LiveEvent) {
		try {
			const res = await api.post<{ room_url: string }>('/v1/settings/live-room/adopt', { live_event_id: ev.id });
			roomUrl = res.room_url ?? '';
		} catch {
			// The session is on either way; the next one simply gets a new link again.
		}
	}

	async function turnOff() {
		for (const e of live) await api.post<LiveEvent>(`/v1/live-events/${e.id}/end`);
	}

	async function toggle(on: boolean) {
		if (busy || on === isOn) return;
		busy = true;
		try {
			await (on ? turnOn() : turnOff());
			toast.success(tr(on ? 'liveEvents.openHours.toast.on' : 'liveEvents.openHours.toast.off'));
		} catch (e: any) {
			toast.error(e.message || tr(on ? 'liveEvents.openHours.error.on' : 'liveEvents.openHours.error.off'));
		} finally {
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
			<Input id="oh-room" type="url" bind:value={roomDraft} placeholder="https://meet.google.com/…" />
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
			disabled={busy}
			aria-label={$t('liveEvents.openHours.switchLabel')}
		/>
	</div>
	<div class="mt-4 flex flex-wrap items-center gap-2">
		{#if joinUrl}
			<a href={joinUrl} target="_blank" rel="noopener noreferrer" class={buttonVariants({ variant: 'outline', size: 'sm' })}>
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
