import './Lines.scss'

function Lines({ text }: { text: string }) {
  if (text === '') return <p className="conflict-none">No lines</p>
  return <pre className="conflict-lines">{text.replace(/\n$/, '')}</pre>
}

export default Lines
