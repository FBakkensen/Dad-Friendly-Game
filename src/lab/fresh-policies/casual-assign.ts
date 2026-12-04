import { CASUAL_MINUTES, CASUAL_SESSIONS } from "../targets";
import { freshPolicy } from "../plain";

export default freshPolicy({
  id: "casual-assign",
  label: "Casual, dedicates a vehicle to the order's slowest run",
  kind: "casual",
  sessionsPerDay: CASUAL_SESSIONS,
  minutesPerSession: CASUAL_MINUTES,
  moves: "once",
  assignment: "starved",
});
