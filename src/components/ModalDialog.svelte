<!--
@component Portals a modal dialog to `document.body`, keeps the rest of the page inert until
it unmounts, and owns one history entry so Back closes it instead of leaving the view underneath.
-->
<script lang="ts">
  import { onMount, tick, type Snippet } from 'svelte'
  import { pushEntry, type Entry } from '../lib/navigation'

  let {
    labelledBy,
    closeOnScrim = false,
    popOnClose = false,
    dialogClass = '',
    onclose,
    onEscape,
    focusOnOpen,
    focusOnClose,
    children,
  }: {
    labelledBy: string
    closeOnScrim?: boolean
    /** When true, close() navigates back so the history entry is already popped when onclose runs. */
    popOnClose?: boolean
    dialogClass?: string
    onclose: () => void
    /** Return true to consume Escape without closing the dialog. */
    onEscape?: () => boolean | void
    /** Element to focus on open; defaults to the dialog container. */
    focusOnOpen?: () => HTMLElement | null | undefined
    /** Element to focus after unmount (evaluated after a tick); defaults to the opener activeElement. */
    focusOnClose?: () => Element | null | undefined
    children: Snippet
  } = $props()

  let root: HTMLElement
  let dialogEl: HTMLElement
  let closing = false

  /** Closes the dialog (via history.back() when popOnClose is set, else directly via onclose). */
  export function close() {
    if (!popOnClose) {
      onclose()
      return
    }
    if (closing) return
    closing = true
    history.back()
  }

  onMount(() => {
    const opener = document.activeElement
    if (root.parentNode !== document.body) document.body.append(root)
    // jsdom has no showModal(), so the page under the dialog is made inert by hand.
    const page = [...document.body.children].filter((el) => el !== root && !el.hasAttribute('inert'))
    for (const el of page) el.setAttribute('inert', '')
    const state = history.state as Entry | null
    const depth = (state?.depth ?? 0) + 1
    pushEntry({ ...state, depth, dialog: true })
    ;(focusOnOpen?.() ?? dialogEl)?.focus()

    const onpop = () => onclose()
    window.addEventListener('popstate', onpop, { once: true })

    return () => {
      window.removeEventListener('popstate', onpop)
      if ((history.state as Entry | null)?.depth === depth) history.back()
      // Svelte only removes nodes under the original mount parent, which no longer holds a portaled root.
      root.remove()
      for (const el of page) el.removeAttribute('inert')
      if (focusOnClose) {
        void tick().then(() => {
          const target = focusOnClose()
          if (target instanceof HTMLElement && target.isConnected && !target.matches(':disabled')) target.focus()
        })
      } else if (opener instanceof HTMLElement && opener.isConnected && !opener.matches(':disabled')) {
        opener.focus()
      }
    }
  })

  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    if (onEscape?.()) return
    close()
  }

  function onScrimClick() {
    if (closeOnScrim) close()
  }
</script>

<div bind:this={root} class="layer" {onkeydown} role="presentation">
  <div class="scrim" onclick={onScrimClick} role="presentation"></div>
  <div bind:this={dialogEl} class="dialog {dialogClass}" role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabindex="-1">
    {@render children()}
  </div>
</div>

<style>
  .layer {
    position: fixed;
    inset: 0;
    z-index: 30;
    display: grid;
    place-items: center;
    padding: 1rem;
  }

  .scrim {
    position: absolute;
    inset: 0;
    background: var(--scrim);
    animation: fade 200ms var(--ease);
  }

  .dialog {
    position: relative;
    width: 100%;
    max-width: 560px;
    max-height: 100%;
    overflow-y: auto;
    padding: 1.25rem 1rem;
    border-radius: var(--shape-xl);
    background: var(--surface-container-high);
    color: var(--on-surface);
    box-shadow: 0 8px 24px rgb(0 0 0 / 25%);
    animation: open 250ms var(--ease);
    outline: none;
  }

  .dialog.padded {
    padding: 1.5rem;
  }

  @keyframes fade {
    from {
      opacity: 0;
    }
  }

  @keyframes open {
    from {
      opacity: 0;
      transform: scale(0.95);
    }
  }
</style>
