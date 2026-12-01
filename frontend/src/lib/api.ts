export type User = {
	booking_accent: string;
	handle?: string;
	id: string;
	email: string;
	name: string;
	timezone: string;
	time_format: '12h' | '24h';
	week_start: number; // 0=Sunday, 1=Monday
	date_format: 'dmy' | 'mdy' | 'ymd';
	avatar_url?: string;
	is_admin: boolean;
	is_owner: boolean;
	role: 'owner' | 'admin' | 'member';
	notify_confirmation: boolean;
	notify_cancellation: boolean;
	notify_reschedule: boolean;
	notify_reminder: boolean;
	notify_host_booking: boolean;
	notify_host_cancel: boolean;
	notify_host_reschedule: boolean;
};

export type EventType = {
	/** Lower first on public person/team pages; ties sort by name, then slug. */
	display_order: number;
	allow_phone_call: boolean;
	id: string;
	slug: string;
	name: string;
	description?: string;
	duration_minutes: number;
	// How often a booking can START, independent of how long it runs. Defaults to the
	// duration on create; editable so a 45-minute meeting can still be offered on the hour.
	slot_interval_minutes: number;
	is_active: boolean;
	is_public: boolean;
	/** Show already-booked times struck through on the booking page instead of hiding
	 *  them. Off by default: the slots endpoint is public, so this makes the host's
	 *  booked hours visible to anyone with the link. */
	show_taken_slots: boolean;
	/** Who sends the booker's calendar invite. 'calendar': each host's connected calendar,
	 *  from the host's own address. 'calnode': Calnode's own invite, from the email sender
	 *  in Settings → Email, so no host's personal address reaches the booker. 'none': no
	 *  invite from either; the hosts' events are guestless, for integrations that send their own. */
	invite_delivery: 'calendar' | 'calnode' | 'none';
	/** Whether Calnode can currently send invites (a sender and working email). Only
	 *  returned on the single event type GET. */
	invite_sender_ready?: boolean;
	location_type: string;
	location_value?: string;
	buffer_before_minutes: number;
	buffer_after_minutes: number;
	min_notice_minutes: number;
	max_future_days: number;
	max_active_bookings: number;
	price_cents: number; // 0 = free
	currency: string;    // ISO 4217, lowercase (e.g. "usd")
	created_at: string;
	subj_confirmation?: string;
	subj_cancellation?: string;
	subj_reschedule?: string;
	subj_reminder?: string;
	/** Sanitized HTML placed on every booking's calendar invite above the Booking ID line. */
	calendar_message?: string | null;
	msg_confirmation?: string;
	msg_cancellation?: string;
	msg_reschedule?: string;
	msg_reminder?: string;
	/** Overrides the conversational assistant's opening chat line; unset = built-in translated default. */
	msg_greeting?: string;
	reminders: number[]; // hours_before values
	routing_mode: 'fixed' | 'round_robin' | 'collective';
	rr_strategy: 'even' | 'soonest' | 'priority';
	/** True when archived — hidden from the default list, is_active forced off. Reversible. */
	archived?: boolean;
	/** Fork: who in the workspace sees it in the admin: everyone ('org', the default) or
	 *  only its owner, hosts and admins ('private'). Unrelated to is_public (the public directory). */
	visibility: 'org' | 'private';
	/** True if the current user owns this event type; false if they host it, or are an admin viewing someone else's. */
	owned?: boolean;
	/** True if the current user may edit it (the owner, or any admin); false = read-only host. */
	can_edit?: boolean;
	/** The user the event type belongs to; its availability and calendar/Zoom connections are theirs. */
	owner_id?: string;
	/** Owner identity, returned when the viewer is not the owner. */
	owner_name?: string;
	owner_email?: string;
};

export type EventTypeHost = {
	user_id: string;
	name: string;
	email: string;
	avatar_url?: string;
	role: 'required' | 'rotation' | 'optional';
	priority: number;
	archived: boolean;
};

export type Question = {
	id: string;
	event_type_id: string;
	label: string;
	type: 'text' | 'select' | 'checkbox';
	options?: string[];
	required: boolean;
	position: number;
};

export type Booking = {
	id: string;
	event_type_slug: string;
	start_at: string;
	end_at: string;
	status: 'confirmed' | 'cancelled';
	attendees: { name: string; email: string }[];
	created_at: string;
	host_name?: string; // populated only in the admin "All bookings" view
	location_value?: string;
	/** Payment fields — present only for paid bookings (omitted when free). */
	payment_status?: 'pending' | 'paid' | 'refunded';
	amount_paid_cents?: number;
	amount_paid_currency?: string;
	/** The booker's RSVP to a Calnode-sent invite; absent until an answer arrives. */
	rsvp_status?: 'accepted' | 'declined' | 'tentative';
	/** Who sent the booker's calendar invite, fixed when the booking was made. */
	invite_delivery?: 'calendar' | 'calnode' | 'none';
};

export type APIKey = {
	id: string;
	name: string;
	created_at: string;
	last_used_at?: string;
	scopes?: string[] | null; // null = full key with the owner's role
};

/** One active member on the team calendar, with the stable palette colour the server assigned. */
export type TeamCalendarMember = {
	id: string;
	name: string;
	avatar_url: string;
	color: string;
};

/** One meeting on the team calendar: a Calnode booking seat or an external calendar event. */
export type TeamCalendarItem = {
	id: string;
	kind: 'booking' | 'external';
	member_id: string;
	title: string;
	start: string; // RFC3339 UTC
	end: string;
	all_day: boolean;
	location: string;
	booking_id?: string;
	event_type_name?: string;
	attendee_name?: string;
	status: string;
	source: 'calnode' | 'google' | 'microsoft' | string;
};

export type TeamCalendarResponse = {
	members: TeamCalendarMember[];
	items: TeamCalendarItem[];
};

/** A share link for the embeddable team calendar. The token is only ever in the create response. */
export type TeamCalendarShare = {
	id: string;
	name: string;
	created_by: string;
	created_at: string;
	revoked_at: string | null;
};

export type TeamCalendarShareCreated = TeamCalendarShare & {
	token: string;
	embed_url: string;
};

export type OAuthConnection = {
	id: string;
	client_name: string;
	created_at: string;
	last_used_at?: string;
	expires_at: string;
};

export type Webhook = {
	id: string;
	url: string;
	events: string[];
	fields?: string[];
	scope?: 'user' | 'org'; // org = fires for every booking in the workspace (admins)
	event_types?: string[]; // event type slugs; empty = every event type
	previous_secret_valid_until?: string; // set while a rotated-out secret still signs
	is_active: boolean;
	created_at: string;
};

export type WebhookDelivery = {
	id: string;
	webhook_id: string;
	event: string;
	status: string;
	booking_id?: string;
	response_status?: number;
	attempt_count: number;
	last_attempted_at?: string;
};

export type CalendarConnection = {
	id: string;
	provider: string;
	account_email: string;
	is_destination: boolean;
	check_conflicts: boolean;
};

export type CalendarPick = {
	id: string;
	name: string;
	primary: boolean;
	writable: boolean; // false for a read-only shared calendar: valid for conflicts, not as a write target
	check_conflicts: boolean;
	is_destination: boolean;
};

export type CalendarStatus = {
	connected: boolean;
	configured?: boolean;
	calendar_id?: string;
	provider?: string;    // destination provider name, when connected
	providers?: string[]; // configured providers available to connect
	connections?: CalendarConnection[]; // all connected calendars (many checked, one destination)
	unconfigured_providers?: string[]; // providers Calnode supports but this instance has no credentials for
	hosts_event_types?: boolean; // the signed-in user owns or hosts at least one event type
};

export type EmailSettings = {
	smtp_host: string;
	smtp_port: string;
	smtp_user: string;
	smtp_pass_set: boolean; // true when a password is stored; never returned directly
	smtp_tls: boolean;
	smtp_starttls: boolean;
	email_from: string;
	email_from_name: string;
	resend_api_key_set: boolean; // true when a key is stored; never returned directly
	// Which path mail actually goes out over. "SMTP fields are filled in" and "mail is
	// being delivered over SMTP" can differ, so the server reports the live answer.
	transport: 'none' | 'smtp' | 'resend_api';
	enabled: boolean;
	/** RSVP tracking for invites Calnode sends: the Resend inbound address RSVPs are routed
	 *  through (e.g. rsvp@reply.example.com). */
	rsvp_address: string;
	resend_webhook_secret_set: boolean; // never returned directly
	/** True when address, webhook secret and Resend API key are all present. */
	rsvp_tracking: boolean;
	/** Where Resend must deliver email.received: this instance's BASE_URL + the inbound path. */
	rsvp_webhook_url: string;
};

export type BrandingSettings = {
	business_name: string;
	logo_url: string;
	logo_height: number;
	logo_opacity: number;
	banner_url: string;
	banner_opacity: number;
	privacy_url: string;
	terms_url: string;
	fallback_locale: string;
	// Show host names + avatars on the public booking pages / widget (default true).
	// Off = only the event/meeting name is shown; enforced server-side.
	show_host_names: boolean;
	supported_locales: { code: string; name: string }[];
};

export type GoogleSettings = {
	client_id: string;
	client_secret_set: boolean;
	configured: boolean;
	/** Identity host the server builds OAuth redirect URIs from. */
	base_url: string;
};

export type SigninSettings = {
	/** Email domains whose Google/Microsoft sign-ins create a member on first login. */
	allowed_signin_domains: string[];
};

export type ZoomSettings = {
	client_id: string;
	client_secret_set: boolean;
	configured: boolean;
	/** Exact redirect URI to register in the Zoom Marketplace app. */
	redirect_uri: string;
};

export type ZoomStatus = {
	configured: boolean; // a Zoom app is set up for the instance
	connected: boolean;  // the current host has connected their Zoom account
};

export type StripeSettings = {
	publishable_key: string;
	secret_key_set: boolean;
	webhook_secret_set: boolean;
	configured: boolean; // can take a payment AND verify the confirming webhook
	/** The endpoint to register in the Stripe dashboard. */
	webhook_url: string;
};

export type LLMSettings = {
	enabled: boolean;
	endpoint: string;
	model: string;
	api_key_set: boolean;
	configured: boolean;
	/** true when a live client is active (enabled + configured). */
	active: boolean;
	/** admin "additional instructions" appended to the base prompt. */
	extra_instructions: string;
	/** read-only, code-owned base system prompt (not editable). */
	base_prompt: string;
};

/** Workspace default participants: addresses invited on the host's calendar event of every
 *  booking (calendar invite only - never emailed by Calnode, never shown to bookers). */
export type ParticipantSettings = {
	default_attendee_emails: string[];
	/** Workspace invite message (sanitized HTML) appended to every new booking's calendar invite. */
	default_calendar_message: string;
};

export type TeamMember = {
	id: string;
	email: string;
	name: string;
	handle?: string;
	timezone: string;
	is_admin: boolean;
	is_owner: boolean;
	role: 'owner' | 'admin' | 'member';
	email_login: boolean;
	provider?: string;
	avatar_url?: string;
	created_at: string;
	archived: boolean;
	has_calendar: boolean; // false = no connected calendar: their bookings send no invites
	archived_at?: string;
	archived_by?: string;
	archived_by_name?: string;
	teams: { id: string; name: string }[];
};

export type Team = {
	id: string;
	name: string;
	slug: string;
	created_at: string;
	member_count: number;
	members?: TeamMemberRef[];
};

export type TeamMemberRef = {
	id: string;
	name: string;
	email: string;
	avatar_url?: string;
	routing_priority: number;
	archived: boolean;
};

export type UpcomingBooking = {
	id: string;
	start_at: string;
	end_at: string;
	event_type_name: string;
	event_type_slug: string;
	attendee_name: string;
	attendee_email: string;
};

export type Invite = {
	id: string;
	email: string;
	expires_at: string;
	created_by: string;
};

export type AvailabilityRule = {
	id: string;
	event_type_id: string | null;
	day_of_week: number;
	start_time: string;
	end_time: string;
};

export type AvailabilityOverride = {
	id: string;
	date: string;
	is_available: boolean;
	reason: 'day_off' | 'out_of_office' | 'custom_hours';
	start_time: string | null;
	end_time: string | null;
	/** Set on per-date rows that belong to a multi-day out-of-office span. */
	group_id?: string;
};

/** A live event / office-hours session (docs/features/live-events.md). */
export type LiveEvent = {
	id: string;
	title: string;
	description: string;
	/** Session type: any short lowercase slug, e.g. office_hours, demo. */
	kind: string;
	status: 'scheduled' | 'live' | 'ended' | 'cancelled';
	host_user_id: string;
	host_name: string;
	scheduled_start_at: string | null;
	scheduled_end_at: string | null;
	started_at: string | null;
	ended_at: string | null;
	auto_start: boolean;
	auto_end: boolean;
	/** The session's join link (minted Meet/Teams link or a manual override). */
	join_url: string;
	/** The link was created by the host's calendar (Meet/Teams), not typed in. */
	join_url_minted: boolean;
	has_calendar_event: boolean;
	/** Whether the workspace's default participants (a notetaker) are invited. */
	invite_default_participants: boolean;
	/** Fork: set on an occurrence of a recurring series. */
	series_id: string | null;
	occurrence_date: string | null;
	/** Field groups edited on this occurrence alone (a series edit leaves them alone). */
	overrides: string[];
	created_by: string;
	created_at: string;
	updated_at: string;
};

/** Fork: a recurring live-event series (internal/handler/live_series.go). */
export type LiveSeries = {
	id: string;
	title: string;
	description: string;
	kind: string;
	/** One host, or several that rotate per occurrence. */
	host_user_ids: string[];
	hosts: { id: string; name: string }[];
	timezone: string;
	/** 0 = Sunday … 6 = Saturday. */
	weekdays: number[];
	interval_weeks: number;
	/** "HH:MM" wall clock in `timezone`. */
	start_time: string;
	duration_minutes: number;
	start_date: string;
	end_date: string | null;
	/** "YYYY-MM-DD" or "YYYY-MM-DD/YYYY-MM-DD". */
	skip_dates: string[];
	/** A standing link every occurrence reuses; '' = a fresh link per occurrence. */
	join_url: string;
	auto_start: boolean;
	auto_end: boolean;
	invite_default_participants: boolean;
	status: 'active' | 'ended';
	created_by: string;
	created_at: string;
	updated_at: string;
};

export type LiveSeriesInput = Partial<Omit<LiveSeries, 'id' | 'hosts' | 'status' | 'created_by' | 'created_at' | 'updated_at' | 'end_date'>> & {
	end_date?: string;
};

export type LiveEventInput = {
	title?: string;
	description?: string;
	kind?: string;
	scheduled_start_at?: string | null;
	scheduled_end_at?: string | null;
	start_now?: boolean;
	host_user_id?: string;
	join_url?: string;
	auto_start?: boolean;
	auto_end?: boolean;
	invite_default_participants?: boolean;
};

async function apiFetch<T>(path: string, opts: RequestInit = {}): Promise<T> {
	const res = await fetch(path, {
		credentials: 'same-origin',
		headers: {
			...(opts.body && typeof opts.body === 'string'
				? { 'Content-Type': 'application/json' }
				: {}),
			...((opts.headers as Record<string, string>) ?? {})
		},
		...opts
	});

	if (res.status === 401) {
		window.location.href = '/admin/login';
		throw new Error('unauthenticated');
	}

	if (res.status === 204) return null as T;

	const data = await res.json().catch(() => ({ error: res.statusText }));
	if (!res.ok) {
		const err = new Error(data.error ?? `HTTP ${res.status}`) as Error & { status?: number };
		err.status = res.status;
		throw err;
	}
	return data as T;
}

export const api = {
	get: <T>(path: string) => apiFetch<T>(path),

	post: <T>(path: string, body?: unknown) =>
		apiFetch<T>(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),

	postForm: <T>(path: string, data: FormData) =>
		apiFetch<T>(path, { method: 'POST', body: data }),

	patch: <T>(path: string, body?: unknown) =>
		apiFetch<T>(path, { method: 'PATCH', body: body ? JSON.stringify(body) : undefined }),

	put: <T>(path: string, body?: unknown) =>
		apiFetch<T>(path, { method: 'PUT', body: body ? JSON.stringify(body) : undefined }),

	del: <T = null>(path: string, body?: unknown) =>
		apiFetch<T>(path, { method: 'DELETE', body: body ? JSON.stringify(body) : undefined })
};
