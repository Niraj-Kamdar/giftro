// The form controls are the app's entire input vocabulary, so what they do on
// a keystroke or a click is worth pinning: the cleaning rule each text control
// applies, the state the multi-colour palette keeps, and the disabled states
// that stop a double submit.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  Choice,
  ColorField,
  Field,
  FormError,
  PaletteField,
  PrimaryButton,
  SecondaryButton,
  Slider,
  TextArea,
  TextInput,
  Toggle,
} from './controls'

afterEach(cleanup)

describe('Field', () => {
  it('renders its label, hint and error, and points the label at the control', () => {
    render(
      <Field label="TITLE" hint="optional" error="Too long." htmlFor="title">
        <TextInput id="title" value="" onChange={() => {}} />
      </Field>,
    )

    expect(screen.getByText('TITLE')).toBeTruthy()
    expect(screen.getByText('optional')).toBeTruthy()
    expect(screen.getByText('Too long.')).toBeTruthy()
    expect(screen.getByRole('textbox', { name: /title/i })).toBe(
      document.getElementById('title'),
    )
  })

  it('names a control and its error even without an explicit htmlFor', () => {
    render(
      <Field label="DISPLAY NAME" error="A name is required.">
        <TextInput value="" onChange={() => {}} />
      </Field>,
    )

    const input = screen.getByRole('textbox', { name: /display name/i })
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id)
    expect(screen.getByRole('alert').textContent).toBe('A name is required.')
  })

  it('labels a group of choices when it is not a single input', () => {
    render(
      <Field label="STATUS">
        <Choice
          options={[
            { value: 'SHIPPED', label: 'SHIPPED' },
            { value: 'IN_PROGRESS', label: 'IN PROGRESS' },
          ]}
          value="SHIPPED"
          onChange={() => {}}
        />
      </Field>,
    )

    expect(screen.getByRole('group', { name: /status/i })).toBeTruthy()
  })
})

describe('TextInput and TextArea', () => {
  it('cleans what was typed before handing it on', () => {
    const onChange = vi.fn()
    render(<TextInput value="" onChange={onChange} />)

    // Invisible padding and a run of spaces: cleanInput strips the first and
    // folds the second, but keeps a trailing space while the person types.
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: '  Hello\u200B  world  ' },
    })

    expect(onChange).toHaveBeenCalledWith('Hello world ')
  })

  it('passes the input mode through, for the numeric fields', () => {
    render(<TextInput value="" onChange={() => {}} inputMode="numeric" />)
    expect(screen.getByRole('textbox').getAttribute('inputmode')).toBe('numeric')
  })

  it('cleans a textarea the same way and honours rows', () => {
    const onChange = vi.fn()
    render(<TextArea value="" onChange={onChange} rows={2} />)

    const area = screen.getByRole('textbox')
    expect(area.getAttribute('rows')).toBe('2')

    fireEvent.change(area, { target: { value: 'one\n\ntwo' } })
    expect(onChange).toHaveBeenCalledWith('one two')
  })
})

describe('Choice and Toggle', () => {
  const options = [
    { value: 'PROJECT', label: 'PROJECT' },
    { value: 'CONTENT', label: 'CONTENT' },
  ] as const

  it('reports the chosen option', () => {
    const onChange = vi.fn()
    render(<Choice options={options} value="PROJECT" onChange={onChange} />)

    fireEvent.click(screen.getByRole('button', { name: 'CONTENT' }))
    expect(onChange).toHaveBeenCalledWith('CONTENT')
  })

  it('lays out in columns only when asked to', () => {
    const { container, unmount } = render(
      <Choice options={options} value="PROJECT" onChange={() => {}} />,
    )
    expect(container.firstElementChild?.className).toContain('flex')

    unmount()
    const { container: grid } = render(
      <Choice options={options} value="PROJECT" onChange={() => {}} columns={2} />,
    )
    expect(grid.firstElementChild?.className).toContain('grid')
  })

  it('fires the toggle callback and styles the active state', () => {
    const onClick = vi.fn()
    render(<Toggle label="PINNED" active onClick={onClick} />)

    const button = screen.getByRole('button', { name: 'PINNED' })
    expect(button.getAttribute('style')).toContain('color')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalled()
  })
})

describe('Slider', () => {
  it('shows the value with its suffix and reports it as a number', () => {
    const onChange = vi.fn()
    render(<Slider value={4} onChange={onChange} min={1} max={10} suffix="px" />)

    expect(screen.getByText('4px')).toBeTruthy()
    fireEvent.change(screen.getByRole('slider'), { target: { value: '7' } })
    expect(onChange).toHaveBeenCalledWith(7)
  })
})

describe('ColorField', () => {
  const presets = [{ name: 'AQUA', value: '#00f5d4' }] as const

  it('offers presets as buttons that report their colour', () => {
    const onChange = vi.fn()
    render(<ColorField value="#000000" onChange={onChange} presets={presets} />)

    fireEvent.click(screen.getByTitle('AQUA'))
    expect(onChange).toHaveBeenCalledWith('#00f5d4')
  })

  it('keeps the hex field and the swatch in sync with the same value', () => {
    const onChange = vi.fn()
    render(<ColorField value="#123456" onChange={onChange} />)

    expect(screen.getByRole('textbox')).toHaveValue('#123456')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '#abcdef' } })
    expect(onChange).toHaveBeenCalledWith('#abcdef')
  })
})

describe('PaletteField', () => {
  it('selects a swatch and edits the selected colour', () => {
    const onChange = vi.fn()
    render(<PaletteField value={['#111111', '#222222']} onChange={onChange} />)

    // The second swatch starts unselected; picking it moves the hex field onto
    // that entry, so the edit below replaces index 1 rather than index 0.
    fireEvent.click(screen.getAllByRole('button', { pressed: false })[0])

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '#abcdef' } })
    expect(onChange).toHaveBeenLastCalledWith(['#111111', '#abcdef'])
  })

  it('adds a copy of the last colour and moves the selection to it', () => {
    const onChange = vi.fn()
    render(<PaletteField value={['#111111', '#222222']} onChange={onChange} />)

    fireEvent.click(screen.getByTitle('Add a colour'))
    expect(onChange).toHaveBeenCalledWith(['#111111', '#222222', '#222222'])
  })

  it('removes the selected colour', () => {
    const onChange = vi.fn()
    render(<PaletteField value={['#111111', '#222222']} onChange={onChange} />)

    fireEvent.click(screen.getByTitle('Remove the selected colour'))
    expect(onChange).toHaveBeenCalledWith(['#222222'])
  })

  it('hides ADD at the cap', () => {
    render(<PaletteField value={['#1', '#2']} onChange={() => {}} max={2} />)
    expect(screen.queryByTitle('Add a colour')).toBeNull()
  })
})

describe('buttons and FormError', () => {
  it('PrimaryButton submits when asked to, and refuses when disabled', () => {
    const onClick = vi.fn()
    render(
      <PrimaryButton type="submit" disabled onClick={onClick}>
        SAVE
      </PrimaryButton>,
    )

    const button = screen.getByRole('button', { name: 'SAVE' })
    expect(button.getAttribute('type')).toBe('submit')
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('SecondaryButton is a plain button that reports clicks', () => {
    const onClick = vi.fn()
    render(<SecondaryButton onClick={onClick}>CANCEL</SecondaryButton>)

    const button = screen.getByRole('button', { name: 'CANCEL' })
    expect(button.getAttribute('type')).toBe('button')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalled()
  })

  it('FormError shows the panel-level message', () => {
    render(<FormError message="Could not save." />)
    expect(screen.getByText('Could not save.')).toBeTruthy()
  })
})
