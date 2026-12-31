/** A timed run or ride and a GPS route recorded on iPhone are separate records, so the choice comes before the start. */
export default function RideHint() {
  return <p className="m-0 text-caption text-muted">Runs and rides here use a timer and the distance you enter, not GPS. To record a GPS route,
    use Routes on iPhone instead. Choose one, so nothing is logged twice.</p>;
}
