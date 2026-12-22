import { cyclePanes } from './panes'

it('goes from a panel that has the focus to the pane in it, or back to the one before it', () => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([new DOMRect()] as never)
  document.body.innerHTML = `
    <div data-pane="nav"><button>nav</button></div>
    <div data-pane="main"><button>main</button></div>
    <aside tabindex="-1"><article data-pane="issue"><button>issue</button></article></aside>`
  const panel = document.querySelector('aside')!
  panel.focus()
  cyclePanes(false)
  expect(document.activeElement).toHaveTextContent('issue')
  panel.focus()
  cyclePanes(true)
  expect(document.activeElement).toHaveTextContent('main')
})
