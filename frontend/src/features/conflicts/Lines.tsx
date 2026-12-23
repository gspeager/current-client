import './Lines.scss'

function Lines({ text }: { text: string }) {
  if (text === '' || text === '\n') return <p className="conflict-none">{text ? 'One blank line' : 'No lines'}</p>
  return <pre className="conflict-lines">{text.replace(/\n$/, '')}</pre>
}

export default Lines
