<script lang="ts">
	// fork: the copy button that sits beside a meeting link in the Live events dialogs.
	// One place for the icon, the tooltip and the toast.
	import { buttonVariants } from '$lib/components/ui/button';
	import * as Tooltip from '$lib/components/ui/tooltip';
	import { t, tr } from '$lib/i18n';
	import { toast } from 'svelte-sonner';

	let { url }: { url: string } = $props();

	function copy() {
		navigator.clipboard
			.writeText(url.trim())
			.then(() => toast.success(tr('liveEvents.toast.copied', { what: tr('liveEvents.table.joinLink') })))
			.catch(() => toast.error(tr('common.copyClipboardError')));
	}
</script>

<Tooltip.Provider>
	<Tooltip.Root>
		<Tooltip.Trigger
			type="button"
			class="{buttonVariants({ variant: 'outline', size: 'icon' })} shrink-0"
			aria-label={$t('liveEvents.tooltip.copyLink')}
			onclick={copy}
		>
			<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="14" height="14" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
		</Tooltip.Trigger>
		<Tooltip.Content>{$t('liveEvents.tooltip.copyLink')}</Tooltip.Content>
	</Tooltip.Root>
</Tooltip.Provider>
