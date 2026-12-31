import { workoutSize, type SharedWorkout } from "@/lib/social/workout";

/** What a workout or program holds, the same for who shares it and for who reads it. */
export default function WorkoutList({ workout }: { workout: SharedWorkout }) {
  return (
    <div className="flex flex-col gap-1 break-words text-caption text-graphite">
      <p className="m-0"><b className="font-semibold text-charcoal">{workout.name}</b> · {workoutSize(workout)}</p>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {workout.days.map((d, i) => (
          <li key={i}>{workout.program && <span className="text-charcoal">{d.name}: </span>}{d.exercises.join(" · ")}</li>
        ))}
      </ul>
    </div>
  );
}
