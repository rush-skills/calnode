// fork: helpers for the Live events page (docs/features/live-events.md): the session
// types it offers in place of a free-text kind, the open-hours switch, and the month grid
// of the calendar view. Pure functions only, so the page and its components stay thin.

import type { LiveEvent } from '$lib/api';

export type SessionType = {
	/** The stored `kind`: what a host page filters the status feed on. */
	kind: string;
	/** Catalogue key of the name shown in the admin. */
	labelKey: string;
	/** Starts the title ("Webinar: <topic>"), so the calendar event says what it is. */
	titlePrefix: string;
};

export const OFFICE_HOURS = 'office_hours';
export const TEST_KIND = 'test';

export const SESSION_TYPES: SessionType[] = [
	{ kind: OFFICE_HOURS, labelKey: 'liveEvents.type.officeHours', titlePrefix: 'Open hours' },
	{ kind: 'webinar', labelKey: 'liveEvents.type.webinar', titlePrefix: 'Webinar' },
	{ kind: 'weekly_onboarding', labelKey: 'liveEvents.type.onboarding', titlePrefix: 'Onboarding' }
];

const TEST_TYPE: SessionType = { kind: TEST_KIND, labelKey: 'liveEvents.type.test', titlePrefix: 'Test' };

export function sessionType(kind: string): SessionType | undefined {
	return [...SESSION_TYPES, TEST_TYPE].find((t) => t.kind === kind);
}

/** A kind's display name: its type's name, or the slug made readable ("demo_day" -> "Demo day"). */
export function kindLabel(kind: string, translate: (key: string) => string): string {
	const type = sessionType(kind);
	if (type) return translate(type.labelKey);
	const s = (kind || '').replace(/[_-]+/g, ' ').trim();
	return s ? s[0].toUpperCase() + s.slice(1) : '';
}

/** A typed kind as the API stores it: a short lowercase slug ("Demo day" -> "demo_day"). */
export function normKind(kind: string): string {
	return kind.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^[_-]+/, '').slice(0, 40);
}

/** Kinds a type picker offers: the three types, test, and `current` when it is none of those. */
export function typeOptions(current: string): string[] {
	const kinds = [...SESSION_TYPES.map((t) => t.kind), TEST_KIND];
	return !current || kinds.includes(current) ? kinds : [...kinds, current];
}

/** "Webinar: <topic>". A topic that already starts with the prefix is left as typed. */
export function prefixedTitle(prefix: string, topic: string): string {
	const t = topic.trim();
	if (!t || !prefix) return t;
	return t.toLowerCase().startsWith(`${prefix.toLowerCase()}:`) ? t : `${prefix}: ${t}`;
}

/** A title without its type's prefix ("Webinar: Batch export" -> "Batch export"), for tight spots. */
export function shortTitle(e: LiveEvent): string {
	const prefix = `${sessionType(e.kind)?.titlePrefix ?? ''}:`.toLowerCase();
	const rest = e.title.toLowerCase().startsWith(prefix) ? e.title.slice(prefix.length).trim() : '';
	return rest || e.title;
}

/** The API's rule for who may start, end or edit a session: an admin, its creator or its host. */
export function canManageSession(
	user: { id: string; is_admin?: boolean } | null | undefined,
	e: LiveEvent
): boolean {
	return !!user && (!!user.is_admin || e.created_by === user.id || e.host_user_id === user.id);
}

/** The open-hours sessions that are live in `events`. */
export function liveOpenHours(events: LiveEvent[]): LiveEvent[] {
	return events.filter((e) => e.kind === OFFICE_HOURS && e.status === 'live');
}

/** How early the open-hours switch picks up a scheduled session instead of adding one. */
const DUE_WINDOW_MS = 30 * 60_000;
const DEFAULT_LENGTH_MS = 60 * 60_000;

/**
 * The scheduled open-hours session the switch should start: one that begins within the
 * next half hour or is inside its window. Starting that one, rather than a new session,
 * keeps a second "live" row from appearing when its own start time comes. Pass only the
 * sessions the viewer may manage: the API refuses to start anyone else's.
 */
export function dueOpenHours(events: LiveEvent[], now: number): LiveEvent | undefined {
	return events
		.filter((e) => e.kind === OFFICE_HOURS && e.status === 'scheduled' && isDue(e, now))
		.sort((a, b) => Date.parse(a.scheduled_start_at!) - Date.parse(b.scheduled_start_at!))[0];
}

/**
 * Where open hours are, or will be once the switch is flipped: the live session's link;
 * else the link of the scheduled session the switch would start (its own, or the room
 * when it has none); else the room. The Join button and the switch both go through
 * this, so a host who joins first and switches on second is where the customers are sent.
 * `mine` says which sessions the viewer may manage.
 */
export function openHoursPlan(
	events: LiveEvent[],
	room: string,
	now: number,
	mine: (e: LiveEvent) => boolean
): { live: LiveEvent[]; due?: LiveEvent; url: string } {
	const live = liveOpenHours(events);
	const due = live.length > 0 ? undefined : dueOpenHours(events.filter(mine), now);
	return { live, due, url: live[0]?.join_url || due?.join_url || room };
}

function isDue(e: LiveEvent, now: number): boolean {
	if (!e.scheduled_start_at) return false;
	const start = Date.parse(e.scheduled_start_at);
	const end = e.scheduled_end_at ? Date.parse(e.scheduled_end_at) : start + DEFAULT_LENGTH_MS;
	return start - DUE_WINDOW_MS <= now && now < end;
}

// ---- Calendar view ----

/**
 * The viewer's LOCAL calendar day as YYYY-MM-DD. toISOString() would give the UTC day,
 * which after ~19:00 in UTC-5 (or before 05:30 in Kolkata) is a different date.
 */
export function localYMD(d = new Date()): string {
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * A 12-hour clock label made short for a calendar chip: "5:00 PM" -> "5pm", "5:30 PM" ->
 * "5:30pm". A 24-hour label ("17:00") is short already and is returned as it is.
 */
export function compactTime(label: string): string {
	const m = label.match(/^(\d{1,2}):(\d{2})\s?([AP]M)$/i);
	if (!m) return label;
	return `${m[1]}${m[2] === '00' ? '' : `:${m[2]}`}${m[3].toLowerCase()}`;
}

/** The instant a session sits on in the calendar: when it ran, else when it is planned. */
export function sessionInstant(e: LiveEvent): string | null {
	return e.started_at ?? e.scheduled_start_at;
}

/** Sessions keyed by local day, each day in time order. Sessions with no date are left out. */
export function sessionsByDay(events: LiveEvent[]): Map<string, LiveEvent[]> {
	const days = new Map<string, LiveEvent[]>();
	for (const e of events) {
		const at = sessionInstant(e);
		if (!at) continue;
		const key = localYMD(new Date(at));
		days.set(key, [...(days.get(key) ?? []), e]);
	}
	for (const list of days.values()) {
		list.sort((a, b) => Date.parse(sessionInstant(a)!) - Date.parse(sessionInstant(b)!));
	}
	return days;
}

/**
 * The days a month view shows: whole weeks from the week holding the 1st to the week
 * holding the last day. `weekStart` is 0 (Sunday) to 6.
 */
export function monthGrid(year: number, month: number, weekStart: number): Date[] {
	const lead = (new Date(year, month, 1).getDay() - weekStart + 7) % 7;
	const daysInMonth = new Date(year, month + 1, 0).getDate();
	const cells = Math.ceil((lead + daysInMonth) / 7) * 7;
	return Array.from({ length: cells }, (_, i) => new Date(year, month, 1 - lead + i));
}
