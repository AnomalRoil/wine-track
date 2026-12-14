import { expect, it } from 'vitest'
import { pickedFile } from './fileInput'

const change = (input: { files: File[] | null; value: string }) => ({ currentTarget: input }) as unknown as Event

it('gives the chosen file and clears the input', () => {
  const file = new File(['x'], 'x.jpg')
  const input = { files: [file], value: 'C:\\fakepath\\x.jpg' }
  expect(pickedFile(change(input))).toBe(file)
  expect(input.value).toBe('')
})

it('gives nothing when no file was chosen', () => {
  expect(pickedFile(change({ files: null, value: '' }))).toBeUndefined()
})
