<!--
@component Asks for the API key over the current view, which stays mounted and inert until the dialog closes.
-->
<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import { settings } from '../lib/settings.svelte'
  import ModalDialog from './ModalDialog.svelte'

  let {
    opener,
    hint,
    onclose,
  }: {
    /** Gets the focus back on close, while it is still on the page. */
    opener: HTMLElement
    /** Id of the key hint that opened the dialog; the actions it describes get the focus once a key replaces it. */
    hint: string
    /** Called once the dialog closed, to unmount it. */
    onclose: () => void
  } = $props()

  const id = $props.id()
  let apiKey = $state(settings.apiKey)
  let workspaceId = $state(settings.workspaceId)
  let field: HTMLInputElement
  let dialog: ModalDialog
  let enabled: Element[] = []

  function save(e: SubmitEvent) {
    e.preventDefault()
    enabled = [...document.querySelectorAll(`[aria-describedby="${hint}"]`)]
    settings.apiKey = apiKey.trim()
    settings.workspaceId = workspaceId.trim()
    dialog.close()
  }

  function focusTarget(): Element | undefined {
    return [opener, ...enabled].find((el) => el.isConnected && !el.matches(':disabled'))
  }
</script>

<ModalDialog
  bind:this={dialog}
  labelledBy="{id}-title"
  closeOnScrim
  popOnClose
  dialogClass="padded"
  {onclose}
  focusOnOpen={() => field}
  focusOnClose={focusTarget}
>
  <form onsubmit={save}>
    <h2 id="{id}-title">{t('key.add')}</h2>
    <p class="muted">{t('key.uses')}</p>
    <label for="{id}-key">{t('settings.apiKey')}</label>
    <input bind:this={field} id="{id}-key" type="password" autocomplete="off" bind:value={apiKey} />
    <label for="{id}-workspace">{t('settings.workspaceId')}</label>
    <input id="{id}-workspace" type="text" autocomplete="off" placeholder="wrkspc_…" bind:value={workspaceId} />
    <div class="actions">
      <button type="button" class="link" onclick={() => dialog.close()}>{t('form.cancel')}</button>
      <button type="submit" class="link" disabled={apiKey.trim() === ''}>{t('form.save')}</button>
    </div>
  </form>
</ModalDialog>

<style>
  h2 {
    margin: 0 0 1rem;
    font-size: 1.5rem;
    font-weight: 400;
  }

  p {
    margin: 0 0 0.5rem;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 1.5rem;
  }
</style>
