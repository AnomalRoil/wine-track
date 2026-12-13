<!-- @component Take a photo with the camera or pick one from the device. -->
<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import Icon from './Icon.svelte'

  let { onpick, disabled = false }: { onpick: (file: File) => void; disabled?: boolean } = $props()

  function picked(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (file) onpick(file)
  }
</script>

<div class="row picker">
  <label class="button">
    <Icon name="camera" size={20} />{t('form.takePhoto')}
    <input type="file" accept="image/*" capture="environment" {disabled} onchange={picked} />
  </label>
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
