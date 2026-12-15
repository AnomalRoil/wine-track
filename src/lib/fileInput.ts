/** The file chosen in the file input `e` fired on, which is cleared so that choosing the same file again still fires. */
export function pickedFile(e: Event): File | undefined {
  const input = e.currentTarget as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  return file
}
