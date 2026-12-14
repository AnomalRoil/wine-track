import { untrack } from 'svelte'
import { openOverlay, type OnBack } from './navigation'

/** Gives the component's overlay a history entry while `open()` holds, so Back calls `onback`. */
export function useOverlay(open: () => boolean, onback: OnBack): void {
  const shown = $derived(open())
  $effect(() => {
    if (shown) return untrack(() => openOverlay(onback))
  })
}
