/** A timed ride and a route from Craft Routes are separate records, so the choice comes before the start. */
export default function RideHint() {
  return <p className="m-0 text-caption text-muted">Rides here use a timer and the distance you enter, not GPS. To record a route,
    use Start ride in Craft Routes instead. Choose one, so the same ride isn&apos;t logged twice.</p>;
}
