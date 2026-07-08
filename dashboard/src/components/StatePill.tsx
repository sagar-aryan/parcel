export function stateColor(state: string): 'green' | 'amber' | 'red' | 'blue' {
  if (state === 'READY' || state === 'COMPLETE') return 'green'
  if (state === 'ALARM' || state === 'ERROR') return 'red'
  if (state === 'BOOT' || state === 'INITIALIZING') return 'blue'
  return 'amber'
}

export default function StatePill({ state }: { state: string }) {
  return (
    <span className={`pill ${stateColor(state)}`}>
      <span className="led" />
      {state}
    </span>
  )
}
