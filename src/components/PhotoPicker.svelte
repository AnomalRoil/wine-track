<!-- @component Take a photo with the camera or pick one from the device. -->
<script module lang="ts">
  /** The file chosen in a file input, which is cleared so that choosing the same file again still fires. */
  export function pickedFile(e: Event): File | undefined {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    return file
  }
</script>

<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import Icon from './Icon.svelte'

  let {
    onpick,
    disabled = false,
    compact = false,
  }: {
    onpick: (file: File) => void
    disabled?: boolean
    /** One button: phones offer both the camera and the gallery for a picker without capture. */
    compact?: boolean
  } = $props()

  function picked(e: Event) {
    const file = pickedFile(e)
    if (file) onpick(file)
  }
</script>

<div class="row picker">
  {#if !compact}
    <label class="button">
      <Icon name="camera" size={20} />{t('form.takePhoto')}
      <input type="file" accept="image/*" capture="environment" {disabled} onchange={picked} />
    </label>
  {/if}
  <label class="button">
    <Icon name="image" size={20} />{t('form.addPhoto')}
    <input type="file" accept="image/*" {disabled} onchange={picked} />
  </label>
</div>

<style>
  .picker {
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.75rem;
    margin-top: 0.75rem;
  }
</style>
