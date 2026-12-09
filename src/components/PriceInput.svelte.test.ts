import { fireEvent, render, screen } from '@testing-library/svelte'
import { expect, it } from 'vitest'
import PriceInput from './PriceInput.svelte'

it('splits a case price per bottle and shows the rounded result on change', async () => {
  const seen: (number | null)[] = []
  render(PriceInput, { id: 'p', value: null, onchange: (v: number | null) => seen.push(v) })
  const input = screen.getByRole('textbox') as HTMLInputElement
  await fireEvent.input(input, { target: { value: '100/6' } })
  await fireEvent.change(input)
  expect(input.value).toBe('16.67')
  expect(seen).toEqual([16.67])
})

it('flags an invalid price and does not report it', async () => {
  const seen: (number | null)[] = []
  render(PriceInput, { id: 'p', value: 12, onchange: (v: number | null) => seen.push(v) })
  const input = screen.getByRole('textbox') as HTMLInputElement
  expect(input.value).toBe('12')
  await fireEvent.input(input, { target: { value: '10/0' } })
  await fireEvent.change(input)
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(input.validity.valid).toBe(false)
  expect(input.validationMessage).not.toBe('')
  expect(seen).toEqual([])

  await fireEvent.input(input, { target: { value: '15' } })
  expect(input.validity.valid).toBe(true)
  expect(input.validationMessage).toBe('')
})

it('blocks form validation while the price is invalid and clears once valid', async () => {
  const form = document.createElement('form')
  document.body.append(form)
  try {
    render(PriceInput, { target: form, props: { id: 'p', value: null } })
    const input = screen.getByRole('textbox') as HTMLInputElement
    expect(form.checkValidity()).toBe(true)

    await fireEvent.input(input, { target: { value: 'not-a-price' } })
    expect(form.checkValidity()).toBe(false)

    await fireEvent.input(input, { target: { value: '' } })
    expect(form.checkValidity()).toBe(true)
  } finally {
    form.remove()
  }
})
